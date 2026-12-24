import { CARS, type CarId, type CarSize } from "../game/contracts";

interface Profile {
  /** Whatever is painted. */
  body: string;
  glass: string;
  /** Joints of doors and bumpers. */
  lines: string;
  headlamp: string;
  tailLamp: string;
  frontAxle: number;
  spokes: number;
}

/** Traced from side views of the game's own models: nose to the left, 300 units to the metre, ground at 480. */
const UNITS = 300;
const GROUND = 480;

const PROFILES: Record<CarId, Profile> = {
  vallesa: {
    body: "M86 422L80 366L96 337L101 268L171 246L466 206L669 80Q702 64 773 64L954 68L1282 192L1345 194L1343 274L1356 325L1342 386L1245 416L955 428H455Z",
    glass:
      "M482 208L681 85L711 83L522 207ZM550 205L724 85L850 84L845 195ZM874 84L949 88L1187 184L874 194ZM995 91L1270 194L1222 192Z",
    lines: "M82 339L1346 308M86 372L1350 340M537 211L531 387L856 384L861 199M789 238H839M89 410L1337 379",
    headlamp: "M103 269L205 252L204 279L101 298Z",
    tailLamp: "M1277 216L1344 213L1342 272L1277 272Z",
    frontAxle: 339,
    spokes: 8,
  },
  garbi: {
    body: "M57 427L67 351L97 287Q188 246 467 221L673 110Q724 87 879 89L974 97L1291 207L1374 199L1381 221L1351 228L1371 301L1370 373L1278 409L960 429H449Z",
    glass:
      "M491 218L684 119L721 111L551 217ZM581 216L734 110Q790 102 893 108L874 210ZM927 110L987 123L1149 194L911 207ZM1026 127L1283 212L1210 207Z",
    lines: "M76 332L1369 312M59 371L1368 348M551 222L538 388L843 387L893 214M839 243H878M464 283H506L499 328H463",
    headlamp: "M94 288L214 265L207 284L88 307Z",
    tailLamp: "M1285 244L1355 238L1364 286L1286 284Z",
    frontAxle: 336,
    spokes: 5,
  },
};

/** A car under its dust sheet, true to its size: what the player's own cars look like is only known to their files. */
export function CoveredCar({ size, paint }: { size: CarSize; paint: string }) {
  const length = size.length * UNITS;
  const height = size.height * UNITS;
  const radius = size.wheelRadius * UNITS;
  const nose = 723 - length / 2;
  const axle = 723 - (size.wheelbase * UNITS) / 2;
  const x = (share: number) => (nose + length * share).toFixed(1);
  const y = (share: number) => (GROUND - height * share).toFixed(1);
  const hem = Array.from({ length: 12 }, (_, i) => {
    const from = 1 - i / 12;
    return `Q${x(from - 1 / 24)} ${y(i % 2 ? 0.12 : 0.05)} ${x(from - 1 / 12)} ${y(0.1)}`;
  }).join("");
  return (
    <svg className="car-profile" viewBox="40 34 1366 452" aria-hidden="true">
      {[axle, axle + size.wheelbase * UNITS].map((centre) => (
        <circle key={centre} cx={centre} cy={GROUND - radius} r={radius} className="car-tyre" />
      ))}
      <path
        d={`M${x(0)} ${y(0.1)}Q${x(-0.005)} ${y(0.5)} ${x(0.08)} ${y(0.56)}Q${x(0.2)} ${y(0.63)} ${x(0.3)} ${y(0.68)}Q${x(0.42)} ${y(1)} ${x(0.56)} ${y(1)}Q${x(0.72)} ${y(0.99)} ${x(0.86)} ${y(0.7)}Q${x(0.99)} ${y(0.66)} ${x(1)} ${y(0.1)}${hem}Z`}
        fill={paint}
        className="car-body"
      />
      <path
        d={`M${x(0.3)} ${y(0.67)}Q${x(0.27)} ${y(0.4)} ${x(0.3)} ${y(0.14)}M${x(0.45)} ${y(0.95)}Q${x(0.41)} ${y(0.5)} ${x(0.46)} ${y(0.14)}M${x(0.66)} ${y(0.97)}Q${x(0.7)} ${y(0.5)} ${x(0.65)} ${y(0.14)}M${x(0.86)} ${y(0.69)}Q${x(0.88)} ${y(0.4)} ${x(0.85)} ${y(0.14)}M${x(0.1)} ${y(0.55)}Q${x(0.12)} ${y(0.35)} ${x(0.1)} ${y(0.14)}`}
        className="car-lines"
      />
    </svg>
  );
}

/** Side view of a car in its paint; every car is drawn at the same scale. */
export function CarProfile({ id, paint }: { id: CarId; paint: string }) {
  const { body, glass, lines, headlamp, tailLamp, frontAxle, spokes } = PROFILES[id];
  const { wheelbase, wheelRadius } = CARS[id];
  const radius = wheelRadius * UNITS;
  return (
    <svg className="car-profile" viewBox="40 34 1366 452" aria-hidden="true">
      <path d={body} fill={paint} className="car-body" />
      <path d={glass} className="car-glass" />
      <path d={headlamp} fill="#dfe6e8" />
      <path d={tailLamp} fill="#d8281c" />
      <path d={lines} className="car-lines" />
      {[frontAxle, frontAxle + wheelbase * UNITS].map((x) => (
        <g key={x} transform={`translate(${x} ${GROUND - radius})`}>
          <circle r={radius + 12} className="car-arch" />
          <circle r={radius} className="car-tyre" />
          <circle r={radius * 0.68} className="car-rim" />
          {Array.from({ length: spokes }, (_, i) => (
            <path
              key={i}
              d={`M0 0V${-radius * 0.66}`}
              transform={`rotate(${(i * 360) / spokes})`}
              className="car-spoke"
            />
          ))}
          <circle r={radius * 0.14} className="car-hub" />
        </g>
      ))}
    </svg>
  );
}
