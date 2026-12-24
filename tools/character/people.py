"""The people of Arraona: every one an individual built from MakeHuman's macro and local targets.

Only assets whose own files agree with the CC0 of their pack are used: culturalibre_hair_02 and
rehmanpolanski_hair_bun_brown in hair01 say AGPL3 in their headers. Colours are sRGB, 0 to 1. `face` amounts are MakeHuman target weights; a name with {} applies to both sides, a pair of
numbers to left and right, because no face is symmetrical.
"""
import mh
import nuria

SYSTEM = "makehuman_system_assets/skins/"
PHOTO = {
    "young woman": (SYSTEM + "young_caucasian_female2/young_lightskinned_female_diffuse2.png", "skins01/skins/onlytheghosts_young_eurasian_female/young_eurasian_female_diffuse.png"),
    "indian woman": ("skins01/skins/cutoff3d_indian_female_skin/indian_skin2e.png", "skins01/skins/onlytheghosts_young_eurasian_female/young_eurasian_female_diffuse.png"),
    "middle-aged woman": ("skins01/skins/onlytheghosts_middle_aged_eurasian_female/middleage_eurasian_female_diffuse.png", SYSTEM + "middleage_caucasian_female/middleage_lightskinned_female_diffuse.png"),
    "old woman": ("skins01/skins/onlytheghosts_old_eurasian_female/old_eurasian_female_diffuse.png", SYSTEM + "middleage_caucasian_female/middleage_lightskinned_female_diffuse.png"),
    "young man": (SYSTEM + "young_caucasian_male/young_lightskinned_male_diffuse.png", SYSTEM + "young_caucasian_male2/young_lightskinned_male_diffuse2.png"),
    "middle-aged man": (SYSTEM + "middleage_caucasian_male/middleage_lightskinned_male_diffuse.png", SYSTEM + "young_caucasian_male2/young_lightskinned_male_diffuse2.png"),
    "old man": ("skins02/skins/onlytheghosts_old_eurasian_male/old_eurasian_male_diffuse.png", SYSTEM + "middleage_caucasian_male/middleage_lightskinned_male_diffuse.png"),
}

PEOPLE = {
    "priya": dict(
        name="Priya", sex="female", age=34, height=1.62,
        races=dict(caucasian=0.66, african=0.18, asian=0.16), muscle=0.46, weight=0.53, shape=0.55, cup=0.5,
        face={
            "head/head-oval": 0.5, "head/head-round": 0.25, "head/head-scale-vert-decr": 0.15,
            "forehead/forehead-scale-vert-decr": 0.2, "eyebrows/eyebrows-trans-down": 0.15,
            "nose/nose-hump-incr": 0.2, "nose/nose-width2-incr": 0.2, "nose/nose-point-width-incr": 0.25, "nose/nose-flaring-incr": 0.2, "nose/nose-scale-vert-incr": 0.1,
            "mouth/mouth-lowerlip-volume-incr": 0.45, "mouth/mouth-upperlip-volume-incr": 0.35, "mouth/mouth-cupidsbow-incr": 0.35, "mouth/mouth-scale-horiz-incr": 0.1,
            "chin/chin-width-decr": 0.25, "chin/chin-height-decr": 0.15, "chin/chin-prominent-incr": 0.1,
            "eyes/{}-eye-scale-incr": (0.55, 0.5), "eyes/{}-eye-height2-incr": 0.35, "eyes/{}-eye-corner2-up": 0.1, "eyes/{}-eye-bag-incr": 0.35,
            "cheek/{}-cheek-bones-incr": 0.2, "cheek/{}-cheek-volume-incr": 0.2, "asym/asym-nose-1-l": 0.2, "asym/asym-mouth-1-r": 0.2,
        },
        skin=dict(photo="indian woman", tone=(0.640, 0.435, 0.300), lip=(0.520, 0.265, 0.225), palm=(0.760, 0.555, 0.430), flush=0.5, shade=0.35),
        eyes=(0.30, 0.17, 0.10), brows=dict(style="eyebrow001", colour=(0.055, 0.040, 0.036), strength=1.0),
        hair=dict(kind="asset", asset="hair01/hair/toigo_curled_under_bob", colour=(0.088, 0.062, 0.054)),
        clothes="priya",
    ),
    "arjun": dict(
        name="Arjun", sex="male", age=53, height=1.71,
        races=dict(caucasian=0.62, african=0.22, asian=0.16), muscle=0.45, weight=0.72, shape=0.35,
        face={
            "head/head-square": 0.35, "head/head-round": 0.3, "head/head-fat-incr": 0.35, "forehead/forehead-scale-vert-incr": 0.2, "forehead/forehead-nubian-incr": 0.1,
            "nose/nose-hump-incr": 0.35, "nose/nose-scale-horiz-incr": 0.3, "nose/nose-point-width-incr": 0.4, "nose/nose-point-down": 0.2, "nose/nose-volume-incr": 0.25,
            "mouth/mouth-lowerlip-volume-incr": 0.35, "mouth/mouth-laugh-lines-in": 0.4, "mouth/mouth-angles-down": 0.1,
            "chin/chin-width-incr": 0.3, "neck/neck-double-incr": 0.35, "neck/neck-scale-horiz-incr": 0.2, "stomach/stomach-tone-decr": 0.5, "stomach/stomach-pregnant-incr": 0.12,
            "eyes/{}-eye-bag-incr": 0.7, "eyes/{}-eye-bag-out": 0.4, "eyes/{}-eye-eyefold-down": (0.35, 0.45), "eyes/{}-eye-scale-incr": 0.2,
            "cheek/{}-cheek-volume-incr": 0.35, "ears/{}-ear-lobe-incr": 0.5, "ears/{}-ear-scale-incr": 0.3, "asym/asym-nose-2-r": 0.35, "asym/asym-jaw-1-l": 0.25,
        },
        skin=dict(photo="middle-aged man", tone=(0.530, 0.350, 0.235), lip=(0.420, 0.225, 0.185), palm=(0.700, 0.500, 0.385), flush=0.35, shade=0.6, spots=0.4),
        eyes=(0.24, 0.13, 0.08), brows=dict(style="eyebrow009", colour=(0.075, 0.065, 0.062), strength=1.0),
        hair=dict(kind="asset", asset="makehuman_system_assets/hair/short01", colour=(0.150, 0.138, 0.132), grey=0.3),
        beard=dict(moustache=1.0, chin=0.0, cheeks=0.0, length=0.0035, colour=(0.12, 0.11, 0.105), grey=0.45, stubble=0.35),
        clothes="arjun",
    ),
    "salma": dict(
        name="Salma", sex="female", age=27, height=1.67,
        races=dict(caucasian=0.88, african=0.12), muscle=0.45, weight=0.5, shape=0.6, cup=0.55,
        face={
            "head/head-oval": 0.6, "head/head-invertedtriangular": 0.2, "forehead/forehead-scale-vert-incr": 0.05,
            "nose/nose-hump-incr": 0.45, "nose/nose-scale-vert-incr": 0.25, "nose/nose-point-down": 0.15, "nose/nose-width1-decr": 0.2, "nose/nose-greek-incr": 0.15,
            "mouth/mouth-upperlip-volume-incr": 0.4, "mouth/mouth-lowerlip-volume-incr": 0.35, "mouth/mouth-angles-up": 0.3, "mouth/mouth-scale-horiz-incr": 0.2,
            "chin/chin-width-decr": 0.35, "chin/chin-cleft-incr": 0.1, "chin/chin-prominent-incr": 0.2,
            "eyes/{}-eye-scale-incr": 0.6, "eyes/{}-eye-corner2-up": (0.35, 0.3), "eyes/{}-eye-height3-incr": 0.25, "eyes/{}-eye-eyefold-angle-up": 0.3,
            "cheek/{}-cheek-bones-incr": 0.45, "cheek/{}-cheek-volume-decr": 0.05, "asym/asym-brown-1-r": 0.3, "asym/asym-nose-3-l": 0.2,
        },
        skin=dict(photo="young woman", tone=(0.770, 0.580, 0.450), lip=(0.650, 0.350, 0.310), palm=(0.830, 0.640, 0.530), flush=0.7, shade=0.3),
        eyes=(0.36, 0.23, 0.12), brows=dict(style="eyebrow002", colour=(0.075, 0.052, 0.044), strength=1.0),
        hair=dict(kind="asset", asset="makehuman_system_assets/hair/long01", colour=(0.165, 0.110, 0.082)),
        clothes="salma",
    ),
    "karim": dict(
        name="Karim", sex="male", age=41, height=1.80,
        races=dict(caucasian=0.84, african=0.16), muscle=0.6, weight=0.55, shape=0.5,
        face={
            "head/head-rectangular": 0.45, "head/head-scale-vert-incr": 0.2, "forehead/forehead-scale-vert-incr": 0.15, "forehead/forehead-temple-decr": 0.2,
            "nose/nose-hump-incr": 0.6, "nose/nose-scale-depth-incr": 0.35, "nose/nose-scale-vert-incr": 0.3, "nose/nose-point-down": 0.25, "nose/nose-width2-incr": 0.15,
            "mouth/mouth-lowerlip-volume-incr": 0.2, "mouth/mouth-scale-horiz-incr": 0.15, "mouth/mouth-laugh-lines-in": 0.2,
            "chin/chin-prominent-incr": 0.3, "chin/chin-bones-incr": 0.35, "chin/chin-height-incr": 0.15, "neck/neck-scale-horiz-incr": 0.1,
            "eyes/{}-eye-bag-incr": (0.45, 0.55), "eyes/{}-eye-eyefold-down": 0.25, "eyes/{}-eye-corner1-down": 0.15, "eyes/{}-eye-trans-in": 0.1,
            "cheek/{}-cheek-bones-incr": 0.35, "cheek/{}-cheek-volume-decr": 0.35, "ears/{}-ear-wing-incr": (0.15, 0.3), "asym/asym-nose-4-l": 0.4, "asym/asym-mouth-2-l": 0.25,
        },
        skin=dict(photo="middle-aged man", tone=(0.690, 0.500, 0.370), lip=(0.560, 0.325, 0.275), palm=(0.770, 0.580, 0.465), flush=0.5, shade=0.4),
        eyes=(0.33, 0.21, 0.11), brows=dict(style="eyebrow012", colour=(0.055, 0.042, 0.038), strength=1.0),
        hair=dict(kind="asset", asset="makehuman_system_assets/hair/short01", colour=(0.090, 0.068, 0.058)),
        beard=dict(moustache=0.7, chin=0.8, cheeks=0.6, length=0.0028, colour=(0.110, 0.080, 0.065), grey=0.0, stubble=0.35),
        clothes="karim",
    ),
    "montse": dict(
        name="Montse", sex="female", age=64, height=1.58,
        races=dict(caucasian=1.0), muscle=0.38, weight=0.68, shape=0.25, cup=0.7,
        face={
            "head/head-round": 0.45, "head/head-fat-incr": 0.2, "head/head-age-incr": 0.2,
            "nose/nose-point-up": 0.1, "nose/nose-point-width-incr": 0.35, "nose/nose-scale-vert-incr": 0.15, "nose/nose-volume-incr": 0.1,
            "mouth/mouth-upperlip-volume-decr": 0.3, "mouth/mouth-angles-up": 0.35, "mouth/mouth-laugh-lines-in": 0.5, "mouth/mouth-dimples-in": 0.3,
            "chin/chin-width-incr": 0.15, "neck/neck-double-incr": 0.4,
            "eyes/{}-eye-bag-incr": 0.6, "eyes/{}-eye-eyefold-down": 0.4, "eyes/{}-eye-corner2-down": (0.25, 0.35), "eyes/{}-eye-scale-incr": 0.35,
            "cheek/{}-cheek-volume-incr": 0.25, "cheek/{}-cheek-trans-down": 0.25, "ears/{}-ear-lobe-incr": 0.6, "asym/asym-eye-2-l": 0.3, "asym/asym-jaw-2-r": 0.25,
        },
        skin=dict(photo="old woman", tone=(0.855, 0.660, 0.545), lip=(0.720, 0.420, 0.385), palm=(0.880, 0.685, 0.590), flush=1.0, shade=0.2, spots=0.7),
        eyes=(0.30, 0.32, 0.29), brows=dict(style="eyebrow005", colour=(0.40, 0.35, 0.31), strength=0.7),
        hair=dict(kind="asset", asset="hair01/hair/toigo_inverted_bob", colour=(0.520, 0.500, 0.475)),
        clothes="montse",
    ),
    "pau": dict(
        name="Pau", sex="male", age=21, height=1.84,
        races=dict(caucasian=1.0), muscle=0.5, weight=0.38, shape=0.6,
        face={
            "head/head-oval": 0.35, "head/head-triangular": 0.15, "head/head-scale-vert-incr": 0.15, "head/head-age-decr": 0.25,
            "nose/nose-scale-horiz-decr": 0.25, "nose/nose-scale-vert-incr": 0.2, "nose/nose-point-up": 0.25, "nose/nose-greek-incr": 0.2,
            "mouth/mouth-lowerlip-volume-incr": 0.25, "mouth/mouth-scale-horiz-incr": 0.2, "mouth/mouth-cupidsbow-incr": 0.2,
            "chin/chin-width-decr": 0.15, "chin/chin-height-incr": 0.2, "chin/chin-cleft-incr": 0.3, "neck/neck-scale-horiz-decr": 0.3, "neck/neck-scale-vert-incr": 0.2,
            "eyes/{}-eye-scale-incr": 0.35, "eyes/{}-eye-corner2-down": (0.2, 0.1), "eyes/{}-eye-trans-out": 0.1,
            "cheek/{}-cheek-volume-decr": 0.3, "ears/{}-ear-wing-incr": (0.45, 0.35), "ears/{}-ear-scale-incr": 0.2, "asym/asym-brown-2-l": 0.3, "asym/asym-nose-1-r": 0.25,
        },
        skin=dict(photo="young man", tone=(0.870, 0.675, 0.555), lip=(0.770, 0.455, 0.410), palm=(0.890, 0.700, 0.600), flush=1.0, shade=0.15, freckles=0.6),
        eyes=(0.33, 0.32, 0.25), brows=dict(style="eyebrow004", colour=(0.215, 0.150, 0.105), strength=0.85),
        hair=dict(kind="asset", asset="hair01/hair/culturalibre_hair_05", colour=(0.330, 0.225, 0.145)),
        beard=dict(moustache=0.0, chin=0.0, cheeks=0.0, length=0.0, colour=(0.33, 0.23, 0.16), stubble=0.16),
        clothes="pau",
    ),
    "rosa": dict(
        name="Rosa", sex="female", age=46, height=1.59,
        races=dict(asian=0.52, caucasian=0.40, african=0.08), muscle=0.45, weight=0.64, shape=0.35, cup=0.6,
        face={
            "head/head-round": 0.4, "head/head-diamond": 0.35, "head/head-scale-horiz-incr": 0.15, "forehead/forehead-scale-vert-decr": 0.15,
            "nose/nose-hump-incr": 0.4, "nose/nose-scale-horiz-incr": 0.25, "nose/nose-point-width-incr": 0.3, "nose/nose-flaring-incr": 0.35, "nose/nose-scale-depth-incr": 0.25,
            "mouth/mouth-lowerlip-volume-incr": 0.35, "mouth/mouth-scale-horiz-incr": 0.25, "mouth/mouth-laugh-lines-in": 0.4, "mouth/mouth-angles-up": 0.25,
            "chin/chin-width-incr": 0.2, "chin/chin-height-decr": 0.1, "neck/neck-double-incr": 0.15,
            "eyes/{}-eye-epicanthus-out": 0.3, "eyes/{}-eye-corner2-up": 0.15, "eyes/{}-eye-bag-incr": (0.5, 0.4), "eyes/{}-eye-height2-incr": 0.15,
            "cheek/{}-cheek-bones-incr": 0.7, "cheek/{}-cheek-volume-incr": 0.25, "asym/asym-cheek-1-l": 0.25, "asym/asym-eye-4-r": 0.25,
        },
        skin=dict(photo="middle-aged woman", tone=(0.675, 0.475, 0.335), lip=(0.580, 0.310, 0.265), palm=(0.780, 0.575, 0.450), flush=0.8, shade=0.4, spots=0.25),
        eyes=(0.22, 0.13, 0.08), brows=dict(style="eyebrow011", colour=(0.062, 0.050, 0.046), strength=0.9),
        hair=dict(kind="asset", asset="makehuman_system_assets/hair/ponytail01", colour=(0.082, 0.062, 0.055)),
        clothes="rosa",
    ),
    "mateo": dict(
        name="Mateo", sex="male", age=29, height=1.75,
        races=dict(caucasian=0.52, african=0.30, asian=0.18), muscle=0.62, weight=0.55, shape=0.55,
        face={
            "head/head-square": 0.35, "head/head-oval": 0.2, "forehead/forehead-scale-vert-decr": 0.1,
            "nose/nose-scale-horiz-incr": 0.2, "nose/nose-point-width-incr": 0.35, "nose/nose-flaring-incr": 0.25, "nose/nose-hump-decr": 0.15, "nose/nose-point-up": 0.1,
            "mouth/mouth-lowerlip-volume-incr": 0.4, "mouth/mouth-upperlip-volume-incr": 0.3, "mouth/mouth-scale-horiz-incr": 0.2, "mouth/mouth-dimples-in": 0.35,
            "chin/chin-bones-incr": 0.3, "chin/chin-prominent-incr": 0.15, "neck/neck-scale-horiz-incr": 0.2,
            "eyes/{}-eye-corner2-up": 0.2, "eyes/{}-eye-eyefold-convex": 0.2, "eyes/{}-eye-scale-incr": (0.2, 0.25),
            "cheek/{}-cheek-bones-incr": 0.3, "cheek/{}-cheek-volume-incr": 0.1, "asym/asym-brown-1-l": 0.35, "asym/asym-nose-2-l": 0.25,
        },
        skin=dict(photo="young man", tone=(0.700, 0.500, 0.355), lip=(0.590, 0.335, 0.285), palm=(0.800, 0.595, 0.470), flush=0.6, shade=0.3),
        eyes=(0.30, 0.18, 0.10), brows=dict(style="eyebrow012", colour=(0.068, 0.050, 0.043), strength=0.95),
        hair=dict(kind="shaved", colour=(0.080, 0.057, 0.046), stubble=0.93),
        beard=dict(moustache=0.6, chin=0.55, cheeks=0.0, length=0.0022, colour=(0.10, 0.072, 0.058), stubble=0.35),
        clothes="mateo",
    ),
    "awa": dict(
        name="Awa", sex="female", age=26, height=1.74,
        races=dict(african=0.95, caucasian=0.05), muscle=0.52, weight=0.47, shape=0.65, cup=0.45,
        face={
            "head/head-oval": 0.55, "head/head-scale-vert-incr": 0.1, "forehead/forehead-nubian-incr": 0.35,
            "nose/nose-scale-horiz-decr": 0.15, "nose/nose-point-width-decr": 0.1, "nose/nose-hump-decr": 0.1, "nose/nose-scale-depth-incr": 0.1,
            "mouth/mouth-upperlip-height-incr": 0.15, "mouth/mouth-cupidsbow-incr": 0.3, "mouth/mouth-angles-up": 0.25,
            "chin/chin-width-decr": 0.35, "chin/chin-prominent-incr": 0.15, "neck/neck-scale-vert-incr": 0.35, "neck/neck-scale-horiz-decr": 0.2,
            "eyes/{}-eye-scale-incr": 0.45, "eyes/{}-eye-corner2-up": (0.3, 0.35), "eyes/{}-eye-height2-incr": 0.2,
            "cheek/{}-cheek-bones-incr": 0.6, "cheek/{}-cheek-volume-decr": 0.05, "asym/asym-mouth-1-l": 0.2, "asym/asym-eye-1-r": 0.25,
        },
        skin=dict(photo="young woman", tone=(0.350, 0.222, 0.152), lip=(0.330, 0.170, 0.150), palm=(0.660, 0.460, 0.355), flush=0.15, shade=0.4),
        eyes=(0.17, 0.095, 0.06), brows=dict(style="eyebrow001", colour=(0.026, 0.020, 0.019), strength=1.0),
        hair=dict(kind="braids", colour=(0.040, 0.030, 0.026)),
        clothes="awa",
    ),
    "samuel": dict(
        name="Samuel", sex="male", age=38, height=1.90,
        races=dict(african=0.88, caucasian=0.12), muscle=0.68, weight=0.6, shape=0.5,
        face={
            "head/head-rectangular": 0.3, "head/head-square": 0.2, "head/head-fat-incr": 0.1, "forehead/forehead-scale-vert-incr": 0.2,
            "nose/nose-scale-horiz-incr": 0.15, "nose/nose-hump-incr": 0.15, "nose/nose-scale-vert-incr": 0.2, "nose/nose-volume-incr": 0.15,
            "mouth/mouth-scale-horiz-incr": 0.25, "mouth/mouth-lowerlip-volume-decr": 0.1, "mouth/mouth-laugh-lines-in": 0.25,
            "chin/chin-bones-incr": 0.4, "chin/chin-width-incr": 0.2, "chin/chin-height-incr": 0.1, "neck/neck-scale-horiz-incr": 0.35,
            "eyes/{}-eye-bag-incr": (0.4, 0.3), "eyes/{}-eye-eyefold-down": 0.2, "eyes/{}-eye-scale-incr": 0.1,
            "cheek/{}-cheek-bones-incr": 0.35, "ears/{}-ear-scale-decr": 0.2, "asym/asym-nose-3-r": 0.4, "asym/asym-jaw-3-l": 0.3,
        },
        skin=dict(photo="middle-aged man", tone=(0.455, 0.298, 0.205), lip=(0.390, 0.222, 0.190), palm=(0.700, 0.500, 0.390), flush=0.2, shade=0.45),
        eyes=(0.20, 0.115, 0.07), brows=dict(style="eyebrow008", colour=(0.032, 0.026, 0.024), strength=0.95),
        hair=dict(kind="shaved", colour=(0.050, 0.042, 0.040), stubble=0.62),
        beard=dict(moustache=0.8, chin=1.0, cheeks=0.75, length=0.0045, colour=(0.052, 0.044, 0.042), grey=0.16, stubble=0.5, coily=True),
        clothes="samuel",
    ),
}


def _universal(sex, age, muscle, weight):
    """Weights of the four neighbours in MakeHuman's muscle and weight grid."""

    def split(v, name):
        out = {}
        if v < 0.5:
            out[f"min{name}"] = 1 - 2 * v
        if v > 0.5:
            out[f"max{name}"] = 2 * v - 1
        out[f"average{name}"] = 1 - sum(out.values())
        return out

    for m, a in split(muscle, "muscle").items():
        for w, b in split(weight, "weight").items():
            yield f"{sex}-{age}-{m}-{w}", a * b


def human(who):
    p = PEOPLE[who]
    h = mh.Human()
    old = max(p["age"] - 25, 0) / 65
    young = 1 - old
    sex = p["sex"]
    stature = p.get("stature", (p["height"] - (1.75 if sex == "male" else 1.63)) * 2.2)
    for age, share in (("young", young), ("old", old)):
        if share == 0:
            continue
        for race, part in p["races"].items():
            h.target(f"macrodetails/{race}-{sex}-{age}", part * share)
        for name, part in _universal(sex, age, p["muscle"], p["weight"]):
            h.target(f"macrodetails/universal-{name}", part * share)
            h.target(f"macrodetails/height/{name}-{'max' if stature > 0 else 'min'}height", part * share * min(abs(stature), 0.6))
            ideal = p["shape"] * 2 - 1
            h.target(f"macrodetails/proportions/{name}-{'ideal' if ideal > 0 else 'uncommon'}proportions", part * share * abs(ideal))
            if sex == "female":
                cup = p["cup"] * 2 - 1
                h.target(f"breast/{name}-{'max' if cup > 0 else 'min'}cup-averagefirmness", part * share * abs(cup))
    for name, amount in p["face"].items():
        if "{}" in name:
            pair = amount if isinstance(amount, tuple) else (amount, amount)
            for side, a in zip("lr", pair):
                h.target(name.format(side), a)
        else:
            h.target(name, amount)
    z = h.group("body").verts[:, 2]
    # The sole of the shoes adds this much; hair is on top of the height, as on a measuring rod.
    h.raw *= (p["height"] - 0.018) / (z.max() - z.min())
    h.raw[:, 1] -= h.group("body").verts[:, 2].min() * 10
    return h


def pattern():
    """The protagonist's vertices. MakeHuman's topology is the same for everybody, so a place on the face is
    named by where it lies on hers, in metres from the middle of the eyes."""
    h = nuria.body()
    eye = 0.5 * (h.joint("joint-l-eye") + h.joint("joint-r-eye"))
    return h.verts - [0, 0, eye[2]]
