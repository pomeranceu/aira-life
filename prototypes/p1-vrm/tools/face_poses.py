"""Facial expressions of Esper Zero as poses of its face bones, baked into morph targets by convert_to_vrm.py.

The model's own blend shapes were lost before we got it (the FBX keeps only empty placeholders), but the
face is fully bone-rigged. Every expression here is a set of rigid moves in head space (centimetres,
degrees): X = model left, Y = up, Z = forward, relative to the Bip001-Head joint at bind pose.

Each entry: bone name prefix -> list of operations
  ("rot", axis, degrees, pivot)   rotate about an axis through pivot (head space, cm)
  ("move", (dx, dy, dz))          translate (cm)
Prefixes ending with "*" apply to both sides; "_L"/"_R" variants mirror X automatically.
"""

# Pivots in head space (cm).
JAW_HINGE = (0.0, 0.3, 0.8)
EYE_L = (3.3, 4.12, 4.29)


def _eye(side):
    return (EYE_L[0] if side == "L" else -EYE_L[0], EYE_L[1], EYE_L[2])


UPPER_LIDS = ("BON_eyelid_up", "BON_eyelid02_up", "BON_eyelid03_up", "BON_eyelid04_up", "BON_eyelid05_up")
LOWER_LIDS = ("BON_eyelid_lo", "BON_eyelid02_lo", "BON_eyelid03_lo")
LOWER_LIP = ("Bon_Lolip_M", "Bon_Lolip01", "Bon_Lolip02")
UPPER_LIP = ("Bon_uplip_M", "Bon_uplip01", "Bon_uplip02")


def jaw(deg, corner_share=0.55):
    ops = {"Bon_yachi_lo": [("rot", "x", deg, JAW_HINGE)]}
    for b in LOWER_LIP:
        ops[b] = [("rot", "x", deg, JAW_HINGE)]
    ops["Bon_colip"] = [("rot", "x", deg * corner_share, JAW_HINGE)]
    ops["Bon_zuiba"] = [("rot", "x", deg * 0.3, JAW_HINGE)]
    return ops


def lids(side, upper_deg=0.0, lower_deg=0.0):
    ops = {}
    for b in UPPER_LIDS:
        ops[f"{b}_{side}"] = [("rot", "x", upper_deg, _eye(side))]
    for b in LOWER_LIDS:
        ops[f"{b}_{side}"] = [("rot", "x", lower_deg, _eye(side))]
    return ops


def merge(*parts):
    out = {}
    for p in parts:
        for k, v in p.items():
            out.setdefault(k, []).extend(v)
    return out


def corners(dx=0.0, dy=0.0, dz=0.0):
    """Mouth corners; dx > 0 = outwards (mirrored per side)."""
    return {"Bon_colip": [("move", (dx, dy, dz))], "Bon_zuiba": [("move", (dx * 0.4, dy * 0.4, 0.0))]}


def lips(dx_in=0.0, dz=0.0, up_dy=0.0, lo_dy=0.0):
    """Lip bones: dx_in > 0 pulls the side lip bones towards the centre (pucker)."""
    ops = {}
    for b in UPPER_LIP:
        ops[b] = [("move", (-dx_in if b != "Bon_uplip_M" else 0.0, up_dy, dz))]
    for b in LOWER_LIP:
        ops[b] = [("move", (-dx_in if b != "Bon_Lolip_M" else 0.0, lo_dy, dz))]
    return ops


def brows(inner=0.0, mid=0.0, outer=0.0, squeeze=0.0):
    return {"Bon_eyebrow01": [("move", (-squeeze, inner, 0.0))],
            "Bon_eyebrow02": [("move", (0.0, mid, 0.0))],
            "Bon_eyebrow03": [("move", (0.0, outer, 0.0))]}


def both_lids(upper, lower):
    return merge(lids("L", upper, lower), lids("R", upper, lower))


def side_brow(side, inner=0.0, mid=0.0, outer=0.0, squeeze=0.0):
    """One eyebrow only (for asymmetric expressions); squeeze > 0 pulls the inner end to the centre."""
    sx = -squeeze if side == "L" else squeeze
    return {f"Bon_eyebrow01_{side}": [("move", (sx, inner, 0.0))],
            f"Bon_eyebrow02_{side}": [("move", (0.0, mid, 0.0))],
            f"Bon_eyebrow03_{side}": [("move", (0.0, outer, 0.0))]}


def side_corner(side, dx=0.0, dy=0.0):
    """One mouth corner; dx > 0 = outwards."""
    sx = dx if side == "L" else -dx
    return {f"Bon_colip_{side}": [("move", (sx, dy, 0.0))], f"Bon_zuiba_{side}": [("move", (sx * 0.4, dy * 0.4, 0.0))]}


def mouth_shift(dx):
    """Moves the whole mouth sideways (not mirrored): dx > 0 = towards the model's left."""
    ops = {"Bon_uplip_M": [("move", (dx, 0.0, 0.0))], "Bon_Lolip_M": [("move", (dx, 0.0, 0.0))]}
    for side in ("L", "R"):
        for b in ("Bon_uplip01", "Bon_uplip02", "Bon_Lolip01", "Bon_Lolip02", "Bon_colip"):
            ops[f"{b}_{side}"] = [("move", (dx, 0.0, 0.0))]
    return ops


CHEEKS_UP = {"Bon_lianjia": [("move", (0.0, 0.28, 0.06))]}

# Upper-lid bones from the inner to the outer corner of the eye (measured positions, see face_bones.py).
UPPER_INNER = ("BON_eyelid04_up", "BON_eyelid02_up")
UPPER_MID = ("BON_eyelid_up",)
UPPER_OUTER = ("BON_eyelid03_up", "BON_eyelid05_up")


def shaped_lids(inner, mid, outer, lower):
    """Upper lid shape per region (degrees, + = closing) and lower lids; both eyes."""
    ops = {}
    for side in ("L", "R"):
        for names, deg in ((UPPER_INNER, inner), (UPPER_MID, mid), (UPPER_OUTER, outer)):
            for b in names:
                ops[f"{b}_{side}"] = [("rot", "x", deg, _eye(side))]
        for b in LOWER_LIDS:
            ops[f"{b}_{side}"] = [("rot", "x", lower, _eye(side))]
    return ops


def sneer(side, up=0.12):
    """Raises the upper lip and the corner on one side (disgust)."""
    sx = 0.05 if side == "L" else -0.05
    return {f"Bon_uplip01_{side}": [("move", (0.0, up, 0.02))], f"Bon_uplip02_{side}": [("move", (0.0, up * 0.8, 0.02))],
            f"Bon_colip_{side}": [("move", (sx, up * 0.7, 0.0))], "Bon_uplip_M": [("move", (0.0, up * 0.4, 0.0))]}

# Full-weight shapes. At runtime visemes are capped at 0.45-0.62 and emotions run at about 0.8, so these
# are the maximum, not the typical look. Eyebrows are mostly hidden by the fringe: the eyelids, cheeks and
# mouth carry the emotion.
EXPRESSIONS = {
    # Visemes (VRM presets aa, ih, ou, ee, oh) — Czech a, i, u, e, o. Rounded lips for o/u (corners in,
    # lips forward, lips parted vertically) instead of a boxy opening.
    "aa": merge(jaw(13.0), corners(0.05, -0.04), lips(lo_dy=-0.06)),
    "ih": merge(jaw(4.0), corners(0.28, 0.06), lips(up_dy=0.04)),
    "ou": merge(jaw(4.0), corners(-0.4, 0.0, 0.25), lips(dx_in=0.14, dz=0.32, up_dy=0.02, lo_dy=-0.02)),
    "ee": merge(jaw(7.0), corners(0.2, 0.03), lips(up_dy=0.03)),
    "oh": merge(jaw(10.0), corners(-0.22, -0.02, 0.12), lips(dx_in=0.06, dz=0.22, up_dy=0.06, lo_dy=-0.05)),
    # Eyes
    "blink": both_lids(62.0, -10.0),
    "blinkLeft": lids("L", 62.0, -10.0),
    "blinkRight": lids("R", 62.0, -10.0),
    # Emotions
    # Happy: eye smile (lower lids rise), lifted cheeks, corners up and out, mouth softly open.
    "happy": merge(both_lids(10.0, -20.0), corners(0.25, 0.38), brows(0.15, 0.15, 0.1), CHEEKS_UP,
                   jaw(3.0), lips(up_dy=0.03)),
    # Relaxed: soft heavy lids, faint smile.
    "relaxed": merge(both_lids(22.0, -6.0), corners(0.06, 0.16), brows(0.05, 0.05, 0.0)),
    # Sad: lids droop towards the OUTER corners while the inner ends lift (the anime "tare-me" look),
    # inner brows up and outer down, corners clearly down, a slight pout; the gaze is lowered at runtime.
    "sad": merge(shaped_lids(inner=-4.0, mid=12.0, outer=24.0, lower=-3.0), corners(-0.06, -0.42),
                 brows(0.5, 0.15, -0.3), lips(lo_dy=0.06), jaw(1.0)),
    # Angry: the former "sad" shape (user review 2026-11-17: it read as anger) — heavy level lids, pressed
    # corners down, brows inner up/outer down.
    "angry": merge(both_lids(17.0, -4.0), corners(-0.05, -0.36), brows(0.45, 0.1, -0.25), lips(lo_dy=0.05)),
    # Disgust: the former "angry" glare plus a one-sided sneer (upper lip and corner raised on the left),
    # squinting lower lids and tense cheeks.
    "disgust": merge(both_lids(13.0, -18.0), corners(-0.04, -0.15), brows(-0.45, -0.15, 0.1, squeeze=0.25),
                     sneer("L", 0.13), side_corner("R", -0.05, -0.12),
                     {"Bon_lianjia_L": [("move", (0.0, 0.2, 0.03))], "Bon_lianjia_R": [("move", (0.0, 0.08, 0.0))]}),
    # Surprised: raised brows, wide eyes, dropped jaw with rounded lips.
    "surprised": merge(both_lids(-14.0, 4.0), jaw(9.0), brows(0.5, 0.5, 0.4), corners(-0.1, 0.0, 0.05)),
    # AIRA-specific (custom expressions)
    # Thinking: one brow up, the other eye narrowed, mouth pulled to one side and pressed.
    "thinking": merge(lids("L", 6.0, -2.0), lids("R", 17.0, -10.0), side_brow("L", 0.35, 0.3, 0.1),
                      side_brow("R", -0.15, -0.05, 0.0, squeeze=0.1), mouth_shift(0.28), side_corner("L", 0.05, 0.1),
                      side_corner("R", -0.08, -0.04), lips(up_dy=-0.03, lo_dy=0.05)),
    # Confused: asymmetric brows, one eye wider, mouth slightly open and uneven.
    "confused": merge(side_brow("L", 0.45, 0.35, 0.15), side_brow("R", -0.25, -0.1, 0.05, squeeze=0.15),
                      lids("L", -6.0, 2.0), lids("R", 8.0, -4.0), jaw(4.0), side_corner("L", -0.05, -0.1),
                      side_corner("R", 0.05, 0.05), mouth_shift(-0.08)),
}

# Preset expressions that should suppress blink/mouth while they are strong (VRM override settings).
OVERRIDES = {
    "happy": {"overrideBlink": "blend", "overrideMouth": "none"},
    "relaxed": {"overrideBlink": "blend"},
    "surprised": {"overrideBlink": "block", "overrideMouth": "blend"},
    "blink": {}, "blinkLeft": {}, "blinkRight": {},
}
