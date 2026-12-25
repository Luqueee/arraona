#pragma once

struct Compressors {
    float primary, secondary, firstHz, secondHz;
};

struct Ports {
    int inletValves;
    double inletDiameter, exhaustDiameter, duration, inletCenter, exhaustCenter;
    double advance[8];
    double throttleDiameter = 0;
    double camTravel = 0;
};

struct Motor {
    int count;
    double bore, stroke, rod, compression, intakeLift, exhaustLift;
    Ports ports;
    int firing[12];
    double headers[12];
    double runner, primary, tail, mechanical, exhaustResponse;
    double bankBias = 0;
    Compressors turbos = {};
    double oddFireDegrees = 0;
    bool crossBankExhaust = false;
    int intakeControl = 0;
};
