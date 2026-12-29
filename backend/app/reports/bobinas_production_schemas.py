"""Structured read-only output for the Bobinas production report (RPB-01)."""
from datetime import date
from typing import Literal
from pydantic import BaseModel, Field

Machine = Literal["MP1", "MP3"]

class ProductionRow(BaseModel):
    article_code: str
    product: str
    bobbins: int = Field(ge=0)
    weight_kg: str
    metraje_total: str | None
    metraje_incomplete: bool = False

class MaterialRow(BaseModel):
    code: str
    material: str
    weight_kg: str
    source: Literal["VINTO-P1-04", "VINTO-P1-31"]

class RecipeMaterialRow(BaseModel):
    product_code: str
    product: str
    code: str
    material: str
    unit: str
    quantity: str
    source: Literal["VINTO-P1-32"] = "VINTO-P1-32"

class ShiftSection(BaseModel):
    shift_code: str
    shift_name: str
    production: list[ProductionRow]
    fiber: list[MaterialRow]
    recipe_materials: list[RecipeMaterialRow] = Field(default_factory=list)

class BobinasProductionReport(BaseModel):
    operating_date: date
    machine: Machine
    shifts: list[ShiftSection]
    # P1-31 records daily machine consumption, not per shift/OT/product.
    chemicals_daily: list[MaterialRow]
    notes: list[str]
