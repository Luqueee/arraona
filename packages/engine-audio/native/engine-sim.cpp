// Single translation unit for the pinned Open Engine Simulator sources. Build with build-engine.sh.
#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstring>
#include "notices.h"
#include "src/rigid_body.cpp"
#include "src/force_generator.cpp"
#include "src/system_state.cpp"
#include "src/part.cpp"
#include "src/utilities.cpp"
#include "src/gas_system.cpp"
#include "src/gaussian_filter.cpp"
#include "src/function.cpp"
#include "src/fuel.cpp"
#include "src/crankshaft.cpp"
#include "src/cylinder_bank.cpp"
#include "src/piston.cpp"
#include "src/camshaft.cpp"
#include "src/valvetrain.cpp"
#include "src/standard_valvetrain.cpp"
#include "src/cylinder_head.cpp"
#include "src/ignition_module.cpp"
#include "src/exhaust_system.cpp"
#include "src/filter.cpp"
#include "src/low_pass_filter.cpp"
#include "src/derivative_filter.cpp"
#include "src/leveling_filter.cpp"
#include "src/jitter_filter.cpp"
#include "include/delay_filter.h"

static Crankshaft crank;
static double inletPressure, inletTemperature;
#include "src/driven-chamber.cpp"
#include "src/boosted-intake.cpp"
#include "engine-profiles.h"
#include "engine-output.h"
#include "rotary.h"
#include "induction.h"

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))
EXPORT(license) const char *license() { return notices; }

static const Motor *motor;
static Rotary rotary;
static constexpr int maxCylinders = 12;
static constexpr double degree = constants::pi / 180, hz = 10000, dt = 1 / hz;
static CylinderBank bank;
static CylinderHead head;
static Piston pistons[maxCylinders];
static DrivenChamber chambers[maxCylinders];
static Induction intake;
static Compressors compressors;
static ExhaustSystem exhaust[2];
static Camshaft inletCam, outletCam;
static StandardValvetrain valves;
static IgnitionModule ignition;
static Fuel fuel;
static Function inletFlow, outletFlow, inletLobe, outletLobe, timing, turbulence, flame;
static DelayFilter delays[maxCylinders];
static double offsets[maxCylinders], weights[maxCylinders], phase, speed, pedal, load, boost;
static EngineOutput audio;
static Manifold manifold;

static void configureHead() {
    const auto &ports = motor->ports;
    const double liftStep = std::max(50 * units::thou, motor->intakeLift / 9);
    inletFlow.initialize(10, liftStep);
    outletFlow.initialize(10, liftStep);
    for (int i = 0; i < 10; ++i) {
        const double lift = i * liftStep;
        inletFlow.addSample(lift, portFlow(ports, lift, true));
        outletFlow.addSample(lift, portFlow(ports, lift, false));
    }
    // Function clamps outside its domain. Both endpoints must seat the valves
    // fully: even a tiny intake leak extinguishes the flame in Chamber::flow.
    inletLobe.initialize(149, degree);
    outletLobe.initialize(149, degree);
    const double halfWidth = ports.duration / 4;
    for (int i = -74; i <= 74; ++i) {
        const double lift = std::abs(i) >= halfWidth ? 0 :
            std::pow(std::max(0., .5 + .5 * std::cos(i * constants::pi / halfWidth)), 1.1);
        inletLobe.addSample(i * degree, motor->intakeLift * lift);
        outletLobe.addSample(i * degree, motor->exhaustLift * lift);
    }
    inletCam.initialize({motor->count, 0, &crank, &inletLobe});
    outletCam.initialize({motor->count, 0, &crank, &outletLobe});
    valves.initialize({&inletCam, &outletCam});
    const double clearance = bank.boreSurfaceArea() * motor->stroke / (motor->compression - 1);
    head.initialize({&bank, &outletFlow, &inletFlow, &valves, clearance,
        149.6 * units::cc, .04826 * .04826, 50 * units::cc, .03175 * .03175});
    intake.initialize(head, *motor);
    for (auto &pipe : exhaust) pipe.initialize({motor->tail, .0028, GasSystem::k_carb(1000),
        motor->primary, GasSystem::k_carb(400), .5, .2, nullptr});
}

static void configureIgnition() {
    timing.initialize(8, units::rpm(1000));
    const double *curve = motor->ports.advance;
    for (int i = 0; i < 8; ++i) timing.addSample(units::rpm(i * 1000), curve[i] * degree);
    ignition.initialize({motor->count, &crank, &timing, units::rpm(10000), 0});
    turbulence.initialize(30, 1);
    for (int i = 0; i < 30; ++i) turbulence.addSample(i, i * .5);
    constexpr double ratios[] = {3,7.5,15,24.75,37.5,46.875,56.25,65.625,75,84.375};
    flame.initialize(10, 5);
    for (int i = 0; i < 10; ++i) flame.addSample(i * 5, ratios[i]);
    Fuel::Parameters gasoline;
    gasoline.turbulenceToFlameSpeedRatio = &flame;
    gasoline.maxBurningEfficiency = 1;
    fuel.initialize(gasoline);
}

// Prescribed slider-crank kinematics: never apply torque back to the game.
static void position(int i) {
    const double r = motor->stroke / 2, x = r * std::sin(phase - offsets[i]);
    auto &body = pistons[i].m_body;
    const double y = r * std::cos(phase - offsets[i]) + std::sqrt(motor->rod * motor->rod - x * x);
    body.v_y = (y - body.p_y) * hz;
    body.p_y = y;
}

static void configureCylinder(int slot) {
    const int i = motor->firing[slot];
    offsets[i] = slot * 4 * constants::pi / motor->count + (slot % 2) * motor->oddFireDegrees * degree;
    ignition.setFiringOrder(i, offsets[i]);
    inletCam.setLobeCenterline(i, offsets[i] + (360 + motor->ports.inletCenter) * degree);
    outletCam.setLobeCenterline(i, offsets[i] + (360 - motor->ports.exhaustCenter) * degree);
    // The S63 routes alternating firings across the V to its two turbines.
    const bool second = motor->crossBankExhaust ? slot % 2 : motor->count > 4 && i >= motor->count / 2;
    auto &pipe = exhaust[second];
    head.setExhaustSystem(i, &pipe);
    head.setHeaderPrimaryLength(i, motor->headers[i]);
    const double length = motor->headers[i] + pipe.getLength();
    delays[i].initialize(length / 343, hz);
    weights[i] = pipe.getAudioVolume() / (motor->count * length * length);
    pistons[i].initialize({nullptr, &bank, i, 0, 0, 0, 0, .35});
    position(i);
    auto &c = chambers[i];
    c.initialize({&pistons[i], &head, &fuel, &turbulence, units::atm, 298.15, units::atm});
    c.m_system.initialize(units::atm, c.getVolume(), 298.15);
}

static float *initialize(float rate, const Motor &profile) {
    motor = &profile;
    compressors = profile.turbos;
    bank.initialize({&crank, 0, 0, 0, motor->bore, motor->rod + motor->stroke / 2, 0, motor->count, 0});
    configureHead();
    configureIgnition();
    for (int i = 0; i < motor->count; ++i) configureCylinder(i);
    ignition.reset();
    return audio.initialize(rate, hz);
}

// Configuration is copied once per worklet instance, in the order written by
// engine-worklet.js. The simulation owns the resulting structures for its lifetime.
static double config[80];
static Motor configuredMotor;
static RotarySpec configuredRotary;
EXPORT(configuration) double *configuration() { return config; }

EXPORT(initialize) float *initializeConfigured(float rate) {
    const double *p = config;
    const bool isRotary = *p++ != 0;
    Compressors pair{float(*p++), float(*p++), float(*p++), float(*p++)};
    if (isRotary) {
        auto &r = configuredRotary;
        r.rotors = int(*p++); r.compression = *p++; r.intakeEnd = *p++;
        r.burnTurns = *p++; r.exhaustStart = *p++; r.inletCfm = *p++; r.outletCfm = *p++;
        for (double &length : r.lengths) length = *p++;
        r.variableIntake = *p++ != 0; r.exhaustResponse = *p++;
        r.turbos = pair;
        motor = nullptr;
        rotary.initialize(r, hz);
        compressors = pair;
        return audio.initialize(rate, hz);
    }
    auto &m = configuredMotor;
    m.count = int(*p++); m.bore = *p++; m.stroke = *p++; m.rod = *p++;
    m.compression = *p++; m.intakeLift = *p++; m.exhaustLift = *p++;
    auto &v = m.ports;
    v.inletValves = int(*p++); v.inletDiameter = *p++; v.exhaustDiameter = *p++;
    v.duration = *p++; v.inletCenter = *p++; v.exhaustCenter = *p++;
    for (double &advance : v.advance) advance = *p++;
    v.throttleDiameter = *p++; v.camTravel = *p++;
    for (int &cylinder : m.firing) cylinder = int(*p++);
    for (double &length : m.headers) length = *p++;
    m.runner = *p++; m.primary = *p++; m.tail = *p++; m.mechanical = *p++;
    m.exhaustResponse = *p++; m.bankBias = *p++; m.oddFireDegrees = *p++;
    m.crossBankExhaust = *p++ != 0; m.intakeControl = int(*p++);
    m.turbos = pair;
    return initialize(rate, m);
}

static double step() {
    inletPressure = units::atm + boost * units::bar;
    inletTemperature = 298.15 + 24 * boost;
    if (!motor) return rotary.step(speed, pedal, speed > 200 && (pedal > .01 || speed < 1750), dt);
    crank.m_body.v_theta = -units::rpm(speed);
    phase -= crank.m_body.v_theta * dt;
    if (phase >= 4 * constants::pi) phase -= 4 * constants::pi;
    crank.m_body.theta = -phase;
    ignition.m_enabled = speed > 200 && (pedal > .01 || speed < 1350);
    ignition.update(dt);
    intake.control(*motor, speed, pedal, dt, inletCam, offsets, chambers);
    double burnt = 0;
    for (int i = 0; i < motor->count; ++i) {
        position(i);
        burnt -= chambers[i].m_nBurntFuel;
        if (ignition.getIgnitionEvent(i)) chambers[i].ignite();
        chambers[i].update(dt);
        chambers[i].resetLastTimestepExhaustFlow();
        chambers[i].resetLastTimestepIntakeFlow();
    }
    ignition.resetIgnitionEvents();
    for (int pass = 0; pass < 2; ++pass) {
        exhaust[0].process(dt / 2);
        if (motor->count > 4) exhaust[1].process(dt / 2);
        intake.breathe(pedal, dt / 2);
        for (int i = 0; i < motor->count; ++i) chambers[i].flow(dt / 2);
    }
    double pulse = 0, nearBank = 0, flow = 0;
    for (int i = 0; i < motor->count; ++i) {
        burnt += chambers[i].m_nBurntFuel;
        flow += chambers[i].getLastTimestepIntakeFlow();
        auto &runner = chambers[i].m_exhaustRunnerAndPrimary;
        const double pressure = runner.pressure() - units::atm + .1 *
            (runner.dynamicPressure(1, 0) + runner.dynamicPressure(-1, 0));
        const double wave = weights[i] * delays[i].fast_f(1600 * pressure);
        pulse += wave;
        if (i < motor->count / 2) nearBank += wave;
    }
    const double heat = burnt * hz * fuel.getEnergyDensity();
    const double pressure = pulse + motor->bankBias * (2 * nearBank - pulse);
    return manifold.sound(*motor, pressure, heat, flow * hz, pedal);
}

EXPORT(render) void render(int count, float rpm, float torque, float throttle, float bar, float first, float second) {
    const bool turbo = compressors.primary > 0;
    if (turbo) audio.compressors(compressors, first, second, rpm);
    for (int n = 0; n < count; ++n) {
        if (audio.tick()) {
            speed += .01 * (rpm - speed);
            pedal += .01 * (throttle - pedal);
            load += .008 * (torque - load);
            if (turbo) boost += .008 * (bar - boost);
            audio.push(speed > 1 ? step() : 0);
        }
        audio.sample(n, speed, load, boost, pedal);
    }
}
