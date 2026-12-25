#pragma once

// A narrow compressor resonance excited by turbulent flow, not a free-running tone.
// Shaft speed scales with the square root of pressure rise at a given air density.
class Compressor {
    float x = 0, y = 0, real = 0, imag = 0, drive = 0, gain = 0;
public:
    void tune(float pressure, float full, float frequency, float rate) {
        const float speed = std::sqrt(pressure / full);
        const float angle = 2 * constants::pi * (850 + frequency * speed) / rate;
        const float decay = std::exp(-2 * constants::pi * (55 + 90 * speed) / rate);
        real = decay * std::cos(angle);
        imag = decay * std::sin(angle);
        drive = std::sqrt(1 - decay * decay);
        gain = speed * speed * .115f;
    }

    float sample(float noise) {
        const float next = real * x - imag * y + drive * noise;
        y = imag * x + real * y;
        x = next;
        return gain * y;
    }
};

// Filter pressure before the output differentiator. Induction follows the
// actual charge drawn by the cylinders, not a separate oscillator.
class Manifold {
    double exhaust = 0, block = 0, induction = 0;
public:
    double sound(const Motor &spec, double pulse, double heat, double flow, double pedal) {
        exhaust += spec.exhaustResponse * (pulse - exhaust);
        block += .12 * (heat - block);
        induction += .32 * (flow - induction);
        return exhaust + block * spec.mechanical + induction * pedal * (8400 / spec.count);
    }
};

// Synchronous AudioWorklet equivalent of the dry Synthesizer::renderAudio chain.
// The upstream worker, mutexes and device ring are unnecessary on the audio thread.
class EngineOutput {
    float samples[128], rate, fraction = 1, increment, previous = 0, current = 0;
    unsigned seed = 41;
    LowPassFilter dc, air, cutoff, hiss, idleBody, idleRollOff, boostDc;
    JitterFilter jitter;
    DerivativeFilter derivative;
    LevelingFilter level;
    Compressor primary, secondary;
    float intakeGain = 0, compressorGain = 0;

    float noise() {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        return static_cast<int>(seed) / 2147483648.f;
    }

public:
    float *initialize(float sampleRate, float simulationRate) {
        rate = sampleRate;
        increment = simulationRate / rate;
        dc.m_dt = air.m_dt = cutoff.m_dt = hiss.m_dt = derivative.m_dt = 1 / rate;
        dc.setCutoffFrequency(14);
        boostDc.m_dt = 1 / rate;
        boostDc.setCutoffFrequency(24);
        air.setCutoffFrequency(2100);
        hiss.setCutoffFrequency(1600);
        cutoff.setCutoffFrequency(4200);
        idleBody.m_dt = idleRollOff.m_dt = 1 / rate;
        idleBody.setCutoffFrequency(580);
        idleRollOff.setCutoffFrequency(850);
        jitter.initialize(static_cast<int>(rate * .00035f), 500, rate);
        jitter.setJitterScale(.23f);
        level.p_target = 10000;
        level.p_maxLevel = 2;
        return samples;
    }

    void compressors(const Compressors &pair, float first, float second, float rpm) {
        // Bring the first compressor forward without raising broadband intake hiss.
        const float high = std::clamp((rpm - 4200) / 2600, 0.f, 1.f);
        intakeGain = .16f + .25f * high;
        compressorGain = .72f + .22f * high;
        if (pair.primary > 0) primary.tune(first, pair.primary, pair.firstHz, rate);
        if (pair.secondary > 0) secondary.tune(second, pair.secondary, pair.secondHz, rate);
    }

    bool tick() const { return fraction >= 1; }
    void push(float pulse) {
        previous = current;
        current = pulse;
        fraction -= 1;
    }

    void sample(int index, float speed, float load, float boost, float pedal) {
        const float input = jitter.fast_f(previous + (current - previous) * fraction);
        fraction += increment;
        const float pressure = input - dc.fast_f(input);
        const float wind = noise();
        const float turbulence = air.fast_f(wind);
        const float signal = derivative.f(input) * .0016f + pressure * (.72f + .28f * turbulence);
        const float dry = level.f(cutoff.fast_f(signal)) / 32768;
        // At closed idle, bypass the bright direct path entirely. Blend it back
        // with throttle or revs before the first compressor spools.
        const float body = idleRollOff.fast_f(idleBody.fast_f(dry));
        const float idle = std::clamp((1550 - speed) / 550, 0.f, 1.f) * std::max(0.f, 1 - 5 * pedal);
        // Compression and rarefaction are asymmetric under boost. Remove the
        // resulting DC offset before mixing in the compressor noise.
        const float pressureBias = -1.35f * boost * dry * dry;
        const float exhaust = dry + idle * (body - dry) + (pressureBias - boostDc.fast_f(pressureBias));
        const float spool = primary.sample(wind) + secondary.sample(noise());
        const float induction = (wind - hiss.fast_f(wind)) * boost * .12f;
        const float start = std::min(speed / 382, 1.f);
        const float turbo = compressorGain * spool * (.45f + .55f * pedal);
        const float mix = exhaust * (.82f + .18f * load) + turbo + intakeGain * induction;
        samples[index] = start * start * start * mix / std::sqrt(1 + mix * mix);
    }
};
