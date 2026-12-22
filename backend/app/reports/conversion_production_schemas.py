"""RPROD-03B: consolidated report; never expose source capture/pallet/bobbin identifiers."""
from datetime import date
from typing import Literal
from pydantic import BaseModel, Field

ConversionMachine = Literal["GAMBINI", "SINCRO_II", "SINCRO_III", "OMET_I", "OMET_II", "8_2", "8_5", "8002", "SERV_4", "WALLY", "PANUELERA"]


class ConversionProductionTotals(BaseModel):
    pallets: int | None = Field(ge=0)
    jabas: int | None = Field(ge=0)
    weight_kg: str | None
    incomplete: bool


class ConversionMaterial(BaseModel):
    code: str
    material: str
    unit: str
    quantity: str


class PendingConversionMaterial(BaseModel):
    # A known catalog code may be displayed, but never an unverified raw code.
    code: str | None
    material: str
    unit: str | None
    quantity: str | None
    reason: Literal["missing_link", "unit_mismatch", "missing_quantity", "negative_consumption", "legacy_contract", "missing_product"]
    expertus_eligible: Literal[False] = False


class ConversionUnitTotal(BaseModel):
    unit: str
    quantity: str


class ConversionProduct(BaseModel):
    article_code: str | None
    product: str
    production: ConversionProductionTotals
    materials: list[ConversionMaterial]
    pending_materials: list[PendingConversionMaterial]
    expertus_material_totals: list[ConversionUnitTotal]
    notes: list[str]


class ConversionShift(BaseModel):
    shift_code: str
    shift_name: str
    products: list[ConversionProduct]


class ConversionProductionReport(BaseModel):
    operating_date: date
    machine: ConversionMachine
    shifts: list[ConversionShift]
    notes: list[str]
