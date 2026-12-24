#pragma once

// https://www.mazda.com/en/experience/mspr/motorsports/lemans/r26b/
// https://www.mazda.com/content/dam/mazda/corporate/mazda-com/ja/pdf/innovation/monozukuri/technology/tech-review/2003/2003_no002.pdf
// One 654 cc chamber per rotor fires each eccentric-shaft turn. Each face
// completes a cycle in three turns. Port windows, burn duration, intake
// tuning, R26B clearance and exhaust geometry are acoustic estimates.
struct RotarySpec {
    int rotors;
    double compression, intakeEnd, burnTurns, exhaustStart, inletCfm, outletCfm;
    double lengths[4];
    Compressors turbos;
};
static constexpr RotarySpec rew{2, 9, .76, .2, 2.13, 320, 390, {2.86, 2.75}, {.38f, .38f, 2600, 3300}};
static constexpr RotarySpec r26b{4, 10, .83, .16, 2.05, 430, 520, {.83, .74, .77, .87}, {}};

class Rotary {
    static constexpr double swept = 654 * units::cc;
    struct Face {
        GasSystem gas;
        double cycle, charge;
    } faces[12];
    DelayFilter branches[4];
    GasSystem::Mix mixture;
    const RotarySpec *spec;
    double clearance, inlet, outlet, exhaust = 0;

    double volume(double cycle) const {
        return clearance + .5 * swept * (1 - std::cos(cycle * (4 * constants::pi / 3)));
    }

    double advance(Face &face, double turns, double dt, double flow, bool firing) {
        auto &gas = face.gas;
        face.cycle += turns;
        if (face.cycle >= 3) face.cycle -= 3;
        const double t = face.cycle;
        gas.setVolume(volume(t));
        if (t < spec->intakeEnd) {
            gas.flow(flow, dt, inletPressure, inletTemperature, mixture);
            face.charge = gas.n();
        } else if (t >= 1.44 && t < 1.44 + spec->burnTurns && firing) {
            const double burnt = gas.react(face.charge * turns / spec->burnTurns, mixture);
            gas.changeEnergy(burnt * .1 * 48.1e6 * .88);
        } else if (t > spec->exhaustStart) {
            const double opening = std::min(1., (t - spec->exhaustStart) / .055);
            return gas.flow(outlet * opening, dt, units::atm, 650) / dt;
        }
        return 0;
    }

public:
    void initialize(const RotarySpec &profile, double hz) {
        spec = &profile;
        clearance = swept / (spec->compression - 1);
        mixture.p_fuel = 1. / 60;
        mixture.p_o2 = 12.5 / 60;
        mixture.p_inert = 1 - mixture.p_fuel - mixture.p_o2;
        inlet = GasSystem::k_carb(spec->inletCfm);
        outlet = GasSystem::k_carb(spec->outletCfm);
        for (int rotor = 0; rotor < spec->rotors; ++rotor) {
            branches[rotor].initialize(spec->lengths[rotor] / 343, hz);
            for (int i = 0; i < 3; ++i) {
                auto &face = faces[rotor * 3 + i];
                face.cycle = i + double(rotor) / spec->rotors;
                face.gas.initialize(units::atm, volume(face.cycle), 298.15);
            }
        }
    }

    double step(double rpm, double throttle, bool firing, double dt) {
        double pulse = 0;
        const double turns = rpm * dt / 60;
        double intake = inlet * (.04 + .96 * throttle);
        if (spec == &r26b) {
            // Approximate ram filling: the telescopic trumpets track the second
            // intake harmonic within the available quarter-wave length range.
            const double length = std::clamp(343 * 7.5 / rpm, .30, .56);
            const double detune = rpm * length / (343 * 7.5) - 1;
            intake *= 1 + .12 * throttle / (1 + 16 * detune * detune);
        }
        for (int rotor = 0; rotor < spec->rotors; ++rotor) {
            double flow = 0;
            for (int i = 0; i < 3; ++i) {
                flow += advance(faces[rotor * 3 + i], turns, dt, intake, firing);
            }
            pulse += branches[rotor].fast_f(flow);
        }
        // Turbines and the road silencer absorb more of the exhaust edge.
        exhaust += (spec == &rew ? .22 : .56) * (pulse - exhaust);
        return exhaust * 12000;
    }
};
