#pragma once

// Estimate effective flow at 28 inches of water from valve curtain and throat
// areas in series. Engine Simulator accepts standard cubic feet per minute.
static double portFlow(const Ports &ports, double lift, bool inlet) {
    const double diameter = inlet ? ports.inletDiameter : ports.exhaustDiameter;
    const double valves = inlet ? ports.inletValves : std::min(ports.inletValves, 2);
    const double curtain = constants::pi * diameter * lift;
    const double throat = constants::pi * .25 * std::pow(.86 * diameter, 2);
    const double area = valves * curtain * throat / std::hypot(curtain, throat);
    return GasSystem::k_28inH2O(.68 * area * std::sqrt(2 * 6975 / 1.18) / .000471947);
}

class DrivenChamber : public CombustionChamber {
public:
    void setRunnerFlow(double flow) { m_manifoldToRunnerFlowRate = flow; }
};

class Induction {
    Intake throttles[6];
    int count;
    double actuator = 0, runnerFlow = 0;
public:
    void initialize(CylinderHead &head, const Motor &spec) {
        const double diameter = spec.ports.throttleDiameter;
        const double scale = std::max(1., spec.count / 6.);
        const double area = constants::pi * diameter * diameter / 4;
        Intake::Parameters port = diameter > 0
            ? Intake::Parameters{area * .12, area, GasSystem::k_carb(190), 0, GasSystem::k_carb(240)}
            : Intake::Parameters{.001 * scale, .001 * scale, GasSystem::k_carb(500 * scale), 0, GasSystem::k_carb(200)};
        port.RunnerLength = spec.runner;
        if (diameter > 0) port.IdleThrottlePlatePosition = .986;
        else port.VelocityDecay = 1;
        count = diameter > 0 ? spec.count : 1;
        for (int i = 0; i < count; ++i) throttles[i].initialize(port);
        for (int i = 0; i < spec.count; ++i) head.setIntake(i, &throttles[count == 1 ? 0 : i]);
        if (spec.intakeControl == 1) runnerFlow = GasSystem::k_carb(220);
    }

    void control(const Motor &spec, double rpm, double pedal, double dt, Camshaft &cam,
                 const double *offsets, DrivenChamber *chambers) {
        if (spec.intakeControl == 1) {
            // T-VIS closes one of two parallel runners, not an intake valve.
            actuator += (double(rpm > 4400) - actuator) * (dt / .06);
            for (int i = 0; i < 4; ++i) chambers[i].setRunnerFlow(runnerFlow * (.5 + .5 * actuator));
        } else if (spec.ports.camTravel > 0) {
            // Two-position VVT on the Blacktop, estimated continuous phasing elsewhere.
            const double target = spec.intakeControl == 2 ? double(pedal > .2 && rpm > 1600 && rpm < 6500)
                : std::clamp(std::min((rpm - 900) / 1700, (7000 - rpm) / 2500), 0., 1.) * pedal;
            actuator += (target - actuator) * (dt / .06);
            const double center = (360 + spec.ports.inletCenter - spec.ports.camTravel * actuator) * constants::pi / 180;
            for (int i = 0; i < spec.count; ++i) cam.setLobeCenterline(i, offsets[i] + center);
        }
    }

    void breathe(double pedal, double dt) {
        for (int i = 0; i < count; ++i) {
            throttles[i].m_throttle = 1 - pedal;
            throttles[i].process(dt);
        }
    }
};
