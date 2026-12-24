"""Nuria Ferrer's body and face: MakeHuman targets chosen by hand for an original, everyday face."""
import mh

HEIGHT = 1.76
Y = "female-young-averagemuscle-averageweight"

BODY = {
    "macrodetails/caucasian-female-young": 0.93,
    "macrodetails/caucasian-female-old": 0.07,
    f"macrodetails/universal-{Y}": 0.62,
    "macrodetails/universal-female-young-maxmuscle-averageweight": 0.3,
    "macrodetails/universal-female-young-averagemuscle-minweight": 0.08,
    f"macrodetails/height/{Y}-maxheight": 0.22,
    f"macrodetails/proportions/{Y}-idealproportions": 0.45,
    f"breast/{Y}-mincup-averagefirmness": 0.25,
}

FACE = {
    "head/head-oval": 0.55,
    "head/head-scale-vert-incr": 0.1,
    "forehead/forehead-scale-vert-decr": 0.15,
    "nose/nose-hump-incr": 0.25,
    "nose/nose-scale-vert-incr": 0.05,
    "nose/nose-point-width-decr": 0.1,
    "nose/nose-scale-horiz-decr": 0.15,
    "nose/nose-point-up": 0.12,
    "chin/chin-prominent-incr": 0.08,
    "chin/chin-width-decr": 0.3,
    "mouth/mouth-scale-horiz-incr": 0.12,
    "mouth/mouth-upperlip-height-incr": 0.35,
    "mouth/mouth-lowerlip-volume-incr": 0.3,
    "mouth/mouth-angles-up": 0.35,
    "mouth/mouth-philtrum-volume-incr": 0.1,
    "eyebrows/eyebrows-trans-up": 0.2,
    "neck/neck-scale-horiz-decr": 0.1,
}
FACE_SIDES = {
    "cheek/{}-cheek-bones-incr": 0.35,
    "cheek/{}-cheek-volume-decr": 0.12,
    "eyes/{}-eye-corner2-up": 0.12,
    "eyes/{}-eye-height2-incr": 0.15,
    "eyes/{}-eye-bag-incr": 0.15,
    "eyes/{}-eye-scale-incr": 0.3,
    "ears/{}-ear-scale-decr": 0.15,
}


def body():
    h = mh.Human()
    for name, amount in {**BODY, **FACE}.items():
        h.target(name, amount)
    for name, amount in FACE_SIDES.items():
        for side in "lr":
            h.target(name.format(side), amount)
    skin = h.group("body").verts
    # Sole and hair add this much; the total is PERSON.height.
    h.raw *= (HEIGHT - 0.0077) / (skin[:, 2].max() - skin[:, 2].min())
    h.raw[:, 1] -= h.group("body").verts[:, 2].min() * 10
    return h


def jeans(h):
    """The trousers of MakeHuman's casual suit, without its T-shirt."""
    suit = h.fit(mh.SYSTEM + "/clothes/female_casualsuit01")
    piece, z = suit.pieces(), suit.centres()[:, 2]
    low = [p for p in set(piece) if z[piece == p].min() < 0.3]
    return suit.keep_faces([p in low for p in piece])


def shoes(h):
    """MakeHuman's running shoes, sole on the ground and without the sock leg that the jeans hide."""
    p = h.fit(mh.SYSTEM + "/clothes/shoes05")
    p.verts[:, 2] += -p.verts[:, 2].min()
    return p.keep_faces(p.centres()[:, 2] < 0.12)
