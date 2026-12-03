"""C1 properties on random inputs (Hypothesis), straight from the basis rules."""

from __future__ import annotations

from hypothesis import given, strategies as st

from c1 import ADMINISTRATIVE, same_value, verify

TEXT = st.text(alphabet="ABCDEFGHJK0123456789-/", min_size=1, max_size=12)
LENGTHS = [("mm", 1e-3), ("m", 1.0), ("cm", 1e-2), ("inch", 0.0254)]


def case(design: dict, new_spec: dict, old_spec: dict | None = None, ctype: str = "permanent", summary: str | None = None):
    change = {"id": "CHG", "assetTag": "P-1", "type": ctype, "oldSpec": old_spec or {}, "newSpec": new_spec}
    if summary is not None:
        change["summary"] = summary
    return {"plant": [{"tag": "P-1", "kind": "pump", "design": design}], "change": change, "config": {}}


@given(mm=st.floats(10, 2000), unit=st.sampled_from(LENGTHS))
def test_the_same_length_in_any_unit_is_in_kind(mm, unit):
    name, metres = unit
    design = {"impellerDiameter": {"value": mm, "unit": "mm", "source": "VENDOR"}}
    new = {"impellerDiameter": {"value": mm * 1e-3 / metres, "unit": name, "source": "USER"}}
    assert verify(case(design, new)).status == "PASS"


@given(mm=st.floats(10, 2000), factor=st.floats(1.000001, 1.5) | st.floats(0.5, 0.999999))
def test_any_real_change_in_a_number_needs_moc(mm, factor):
    design = {"impellerDiameter": {"value": mm, "unit": "mm", "source": "VENDOR"}}
    new = {"impellerDiameter": {"value": mm * factor, "unit": "mm", "source": "USER"}}
    r = verify(case(design, new))
    assert r.status == "NEEDS_MOC" and r.differs == ("impellerDiameter",)


@given(part=TEXT, other=TEXT, summary=st.sampled_from(["like-for-like", "same as before", "replacement in kind", ""]))
def test_the_requester_label_never_decides(part, other, summary):
    design = {"sealPartNumber": part}
    with_label = verify(case(design, {"sealPartNumber": other}, summary=summary)).status
    without = verify(case(design, {"sealPartNumber": other})).status
    assert with_label == without == ("PASS" if part == other else "NEEDS_MOC")


@given(part=TEXT, pad=st.sampled_from(["", " ", "  ", "\t"]))
def test_text_compares_after_trimming(part, pad):
    assert verify(case({"sealPartNumber": part}, {"sealPartNumber": pad + part + pad})).status == "PASS"


@given(field=st.sampled_from(sorted(ADMINISTRATIVE)), old=TEXT, new=TEXT)
def test_administrative_fields_never_matter(field, old, new):
    r = verify(case({"sealPartNumber": "A"}, {"sealPartNumber": "A", field: new}, old_spec={field: old}))
    assert r.status == "PASS"
    # Not even when there is no old value on record.
    assert verify(case({}, {field: new})).status == "PASS"


@given(name=st.sampled_from(["sealMaterial", "casingRating", "notes", "colour"]), value=TEXT)
def test_an_unclassified_field_with_no_old_value_needs_data(name, value):
    r = verify(case({}, {name: value}))
    assert r.status == "NEEDS_DATA" and r.missing_old == (name,)


@given(part=TEXT)
def test_a_temporary_change_is_never_in_kind(part):
    assert verify(case({"sealPartNumber": part}, {"sealPartNumber": part}, ctype="temporary")).status == "NEEDS_MOC"


@given(old=TEXT, new=TEXT, design_value=TEXT)
def test_old_spec_wins_over_design_data(old, new, design_value):
    r = verify(case({"sealPartNumber": design_value}, {"sealPartNumber": new}, old_spec={"sealPartNumber": old}))
    assert r.status == ("PASS" if old == new else "NEEDS_MOC")


@given(a=TEXT, b=TEXT)
def test_missing_data_outranks_a_difference(a, b):
    r = verify(case({"sealPartNumber": a}, {"sealPartNumber": a + "X", "sealMaterial": b}))
    assert r.status == "NEEDS_DATA"


@given(b=TEXT)
def test_a_temporary_change_needs_moc_even_with_missing_data(b):
    assert verify(case({}, {"bypassInstalled": True, "note": b}, ctype="temporary")).status == "NEEDS_MOC"


def test_values_of_different_kinds_differ():
    mm = {"value": 240, "unit": "mm", "source": "VENDOR"}
    assert not same_value(mm, {"value": 240, "unit": "barg", "source": "USER"})
    assert not same_value(mm, 240)
    assert not same_value(mm, "240 mm")
    assert not same_value("240", 240)
    assert not same_value(True, 1)
