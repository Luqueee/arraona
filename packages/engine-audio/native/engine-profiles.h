#pragma once

// Nominal geometry in metres. The game supplies speed, torque and both turbo
// pressures. These are acoustic estimates, not measured port or ECU maps:
// rod lengths, cams, valve diameters, spark, runner lengths and attenuation.
struct Compressors {
    float primary, secondary, firstHz, secondHz;
};

struct Ports {
    int inletValves;
    double inletDiameter, exhaustDiameter, duration, inletCenter, exhaustCenter;
    double advance[8]; // degrees BTDC in 1000 rpm increments
    double throttleDiameter = 0; // zero for shared plenum
    double camTravel = 0; // crank degrees of inlet advance
};

struct Motor {
    int count;
    double bore, stroke, rod, compression, intakeLift, exhaustLift;
    Ports ports;
    int firing[12]; // zero-based, consecutive indices within each bank
    double headers[12];
    double runner, primary, tail, mechanical, exhaustResponse;
    double bankBias = 0;
    Compressors turbos = {};
    double oddFireDegrees = 0;
};

// 4A-GE 20V Blacktop (individual throttles and VVT), 16V big port (T-VIS), 5E-FHE.
// https://club4ag.com/tech-data/camshaft-comparison-chart-4a-ge-16-valve/
// https://club4ag.com/tech-data/ae86-and-installing-20v-4a-ge/
static constexpr Motor blacktop{4, .081, .077, .122, 11, .0082, .00797,
    {3, .0265, .026, 250, 125, 110, {10, 10, 18, 24, 28, 30, 32, 32}, .045, 30},
    {0, 2, 3, 1}, {.57, .48, .50, .59}, .32, .15, 2.54, .012, .24};
static constexpr Motor ae86{4, .081, .077, .122, 9.4, .00756, .00756,
    {2, .0305, .0255, 240, 111, 111, {10, 10, 20, 28, 32, 34, 34, 34}},
    {0, 2, 3, 1}, {.61, .49, .47, .63}, .39, .21, 2.86, .009, .24};
static constexpr Motor sera{4, .074, .087, .13, 9.8, .0075, .007,
    {2, .0295, .0255, 244, 110, 113, {10, 10, 21, 27, 30, 32, 34, 34}},
    {0, 2, 3, 1}, {.36, .29, .31, .39}, .43, .18, 2.18, .008, .19};

// BMW S58 and Nissan RB26DETT: two groups of three, six throttles on the Nissan.
static constexpr Motor s58{6, .084, .09, .145, 9.3, .010, .0095,
    {2, .032, .028, 248, 119, 114, {7, 10, 14, 17, 18, 21, 24, 26}, 0, 22},
    {0, 4, 2, 5, 1, 3}, {.18, .09, .15, .16, .08, .17},
    .31, .22, 2.98, .012, .26, .24, {.5f, .5f, 2900, 3180}};
static constexpr Motor rb26{6, .086, .0737, .1215, 8.5, .009, .0087,
    {2, .0345, .030, 256, 113, 113, {15, 15, 20, 24, 19, 20, 23, 25}, .045},
    {0, 4, 2, 5, 1, 3}, {.24, .12, .21, .22, .13, .25},
    .29, .32, 2.72, .016, .34, .17, {.5f, .5f, 3200, 3650}};
// JZA80 RZ: square-bore 2JZ-GTE VVT-i, common plenum and sequential turbos.
static constexpr Motor jzGte{6, .086, .086, .142, 8.5, .00825, .0084,
    {2, .0336, .029, 236, 119, 112, {10, 14, 19, 17, 15, 17, 21, 24}, 0, 25},
    {0, 4, 2, 5, 1, 3}, {.29, .2, .14, .16, .21, .3},
    .36, .29, 2.96, .009, .21, .075, {.6f, .2f, 2350, 2980}};
// NSX circuit build: use the 3,493 cc JNC1 long block, not the hybrid system.
// https://global.honda/en/technical-review/PDF/029-2/Vol.29-2e.pdf
static constexpr Motor nsx{6, .091, .0895, .153, 10, .0105, .010,
    {2, .035, .030, 256, 120, 112, {10, 12, 16, 20, 18, 21, 24, 27}, 0, 20},
    {0, 3, 1, 4, 2, 5}, {.31, .19, .26, .24, .16, .29},
    .26, .21, 1.43, .014, .36, .37, {.5f, .5f, 2700, 3900}};
// S63TU4 hot-V cross-bank collectors and M159 naturally aspirated V8.
static constexpr Motor s63{8, .089, .0883, .144, 10, .010, .009,
    {2, .033, .029, 250, 118, 115, {8, 10, 14, 16, 17, 20, 23, 25}, 0, 20},
    {0, 4, 3, 7, 5, 2, 6, 1}, {.26, .16, .12, .22, .24, .15, .13, .23},
    .32, .19, 3.14, .009, .21, .43, {.425f, .425f, 2200, 2620}};
static constexpr Motor m159{8, .1022, .0946, .16, 11.3, .012, .011,
    {2, .040, .034, 278, 114, 110, {12, 14, 21, 26, 29, 30, 31, 32}, 0, 14},
    {0, 4, 3, 7, 5, 2, 6, 1}, {.58, .48, .46, .56, .61, .49, .47, .59},
    .36, .35, 1.85, .016, .36, .56};
// Common-pin 90-degree V10: alternating 90 and 54 crank degrees.
static constexpr Motor gallardo{10, .0845, .0928, .154, 12.5, .011, .0105,
    {2, .0325, .028, 268, 118, 110, {9, 12, 18, 23, 26, 28, 30, 32}, 0, 18},
    {0, 5, 4, 9, 1, 6, 2, 7, 3, 8}, {.49, .41, .35, .43, .53, .47, .39, .34, .41, .51},
    .23, .28, 1.38, .018, .41, .18, {}, 18};
// Ferrari F140 variants. XX compression and cam data are estimates.
static constexpr Motor f140xx{12, .092, .0752, .143, 13, .012, .0115,
    {2, .036, .031, 288, 115, 108, {12, 14, 19, 24, 26, 29, 32, 34}, 0, 16},
    {0, 11, 4, 7, 2, 9, 5, 6, 1, 10, 3, 8},
    {.66, .64, .62, .63, .65, .67, .65, .63, .61, .62, .64, .66}, .22, .24, 2.16, .022, .49, .16};
static constexpr Motor f140hc{12, .094, .078, .145, 13.6, .0125, .012,
    {2, .037, .0315, 282, 120, 111, {10, 12, 17, 22, 25, 28, 31, 33}, 0, 22},
    {0, 11, 4, 7, 2, 9, 5, 6, 1, 10, 3, 8},
    {.52, .48, .45, .46, .49, .54, .53, .49, .46, .47, .50, .55}, .27, .19, 1.58, .018, .45, .22};
