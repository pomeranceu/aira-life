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


EXPRESSIONS = {
    # Visemes (VRM presets aa, ih, ou, ee, oh) — Czech a, i, u, e, o.
    "aa": merge(jaw(15.0), corners(0.1, -0.05), lips(lo_dy=-0.1)),
    "ih": merge(jaw(5.0), corners(0.35, 0.08), lips(up_dy=0.05)),
    "ou": merge(jaw(5.0), corners(-0.45, 0.0, 0.25), lips(dx_in=0.18, dz=0.35)),
    "ee": merge(jaw(8.0), corners(0.25, 0.03), lips(up_dy=0.04)),
    "oh": merge(jaw(11.0), corners(-0.3, -0.05, 0.15), lips(dx_in=0.1, dz=0.2)),
    # Eyes
    "blink": both_lids(62.0, -10.0),
    "blinkLeft": lids("L", 62.0, -10.0),
    "blinkRight": lids("R", 62.0, -10.0),
    # Emotions
    "happy": merge(both_lids(14.0, -14.0), corners(0.25, 0.35), brows(0.15, 0.15, 0.1),
                   {"Bon_lianjia": [("move", (0.0, 0.25, 0.05))]}),
    "relaxed": merge(both_lids(20.0, -6.0), corners(0.1, 0.15)),
    "sad": merge(both_lids(12.0, 0.0), corners(0.0, -0.3), brows(0.35, 0.05, -0.2)),
    "angry": merge(both_lids(8.0, -10.0), corners(-0.05, -0.15), brows(-0.35, -0.2, 0.05, squeeze=0.15)),
    "surprised": merge(both_lids(-12.0, 4.0), jaw(7.0), brows(0.5, 0.5, 0.4)),
    # AIRA-specific (custom expressions)
    "thinking": merge(lids("L", 12.0, -4.0), lids("R", 18.0, -8.0), corners(-0.05, -0.05),
                      {"Bon_eyebrow01_L": [("move", (0.0, 0.3, 0.0))], "Bon_eyebrow02_L": [("move", (0.0, 0.3, 0.0))],
                       "Bon_eyebrow01_R": [("move", (0.0, -0.15, 0.0))]}),
    "confused": merge(brows(0.25, 0.1, -0.1), {"Bon_eyebrow01_R": [("move", (0.0, -0.2, 0.0))]},
                      corners(-0.05, -0.1), lids("R", 10.0, -6.0)),
}

# Preset expressions that should suppress blink/mouth while they are strong (VRM override settings).
OVERRIDES = {
    "happy": {"overrideBlink": "blend", "overrideMouth": "none"},
    "relaxed": {"overrideBlink": "blend"},
    "surprised": {"overrideBlink": "block", "overrideMouth": "blend"},
    "blink": {}, "blinkLeft": {}, "blinkRight": {},
}
