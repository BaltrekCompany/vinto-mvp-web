"""FOFF-03: reference bundle is authoritative, deterministic, and fail-closed."""
import hashlib
import uuid
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app.foff_conversion_references import (
    ConversionReferencesUnavailable, conversion_reference_bundle,
)
from app.quality.offline_capture_scope import _canonical

VERSION_ID = uuid.UUID("dddddddd-dddd-4ddd-8ddd-dddddddddddd")
FIELD_ID = uuid.UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
GROUP_ID = uuid.UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")

def _field():
    return SimpleNamespace(id=FIELD_ID,key="merma",value_type="decimal",source="manual",required=True,
                           group_id=None,unit="kg",display_order=1,options=("OK","NO"))

def _group():
    return SimpleNamespace(id=GROUP_ID,code="bobinas",display_order=1,
                           repeatable=True,min_rows=1,max_rows=50)

class _Connection:
    """Only the queries used by the authoritative reference reader are admitted."""
    def __init__(self, field_label):
        self.field_label = field_label

    def execute(self, query, parameters):
        if "FROM vinto_master.article ar" in query:
            assert parameters == (["PAPEL", "RECORTE"],)
            return SimpleNamespace(fetchall=lambda: [("PAPEL", "Papel de prueba"), ("RECORTE", "Recorte de prueba")])
        assert parameters == (VERSION_ID,)
        if "SELECT version_number FROM vinto_config.form_version" in query:
            return SimpleNamespace(fetchone=lambda: (4,))
        if "SELECT name FROM vinto_config.form_version" in query:
            return SimpleNamespace(fetchone=lambda: ("Formulario publicado de prueba",))
        if "SELECT id, label FROM vinto_config.field_definition" in query:
            return SimpleNamespace(fetchall=lambda: [(FIELD_ID, self.field_label)])
        if "SELECT id, label FROM vinto_config.field_group" in query:
            return SimpleNamespace(fetchall=lambda: [(GROUP_ID, "Bobinas e insumos")])
        raise AssertionError(f"Unexpected reference query: {query}")

def _bundle(code, *,version=4, nominal=("2.5","f"*64), field_label="Merma registrada"):
    machine="GAMBINI" if code=="VINTO-P1-12" else "OMET_I"
    if code in ("VINTO-P1-11","VINTO-P1-16"):
        machine="GAMBINI"
    with patch("app.foff_conversion_references.published_form_version",return_value=VERSION_ID), \
         patch("app.foff_conversion_references.load_fields",return_value=[_field()]), \
         patch("app.foff_conversion_references.load_groups",return_value=[_group()]), \
         patch("app.foff_conversion_references.recipe_codes",return_value={"10342":frozenset(("PAPEL","RECORTE"))}), \
         patch("app.foff_conversion_references._nominal",return_value=nominal):
        return conversion_reference_bundle(_Connection(field_label),machine_id=uuid.uuid4(),
            machine_code=machine,article_code="10342",form_code=code,form_version=version)

def test_reference_digest_stable_and_contains_group_recipe_and_weight():
    one=_bundle("VINTO-P1-11")
    two=_bundle("VINTO-P1-11")
    assert one["bundle"]["references"]["recipe_material_codes"]==["PAPEL","RECORTE"]
    assert one["bundle"]["references"]["recipe_material_labels"]=={"PAPEL":"Papel de prueba","RECORTE":"Recorte de prueba"}
    assert one["bundle"]["definition"]["name"]=="Formulario publicado de prueba"
    assert one["bundle"]["definition"]["groups"][0]["code"]=="bobinas"
    assert one["bundle"]["definition"]["groups"][0]["label"]=="Bobinas e insumos"
    assert one["bundle"]["definition"]["fields"][0]["label"]=="Merma registrada"
    assert one["bundle"]["definition"]["fields"][0]["options"]==["NO","OK"]
    assert one["sha256"]==two["sha256"]
    assert one["sha256"]==hashlib.sha256(_canonical(one["bundle"])).hexdigest()
    pallet=_bundle("VINTO-P1-12")
    assert pallet["bundle"]["references"]["pallet"]["number_allocated"] is False
    assert pallet["bundle"]["references"]["pallet"]["nominal_weight_kg"]=="2.5"

def test_no_fallback_when_recipe_or_nominal_unavailable():
    with pytest.raises(ConversionReferencesUnavailable,match="pallet_weight_unavailable"):
        _bundle("VINTO-P1-12",nominal=None)
    with pytest.raises(ConversionReferencesUnavailable,match="published_version_changed"):
        _bundle("VINTO-P1-16",version=3)

def test_code_outside_conversion_fails_closed():
    with pytest.raises(ConversionReferencesUnavailable,match="form_not_allowed"):
        _bundle("VINTO-P1-18")


def test_published_presentation_is_covered_by_reference_digest():
    first = _bundle("VINTO-P1-11")
    renamed = _bundle("VINTO-P1-11", field_label="Merma actualizada")
    assert first["bundle"]["definition"]["fields"][0]["key"] == renamed["bundle"]["definition"]["fields"][0]["key"]
    assert renamed["bundle"]["definition"]["fields"][0]["label"] == "Merma actualizada"
    assert first["sha256"] != renamed["sha256"]
    assert renamed["sha256"] == hashlib.sha256(_canonical(renamed["bundle"])).hexdigest()
