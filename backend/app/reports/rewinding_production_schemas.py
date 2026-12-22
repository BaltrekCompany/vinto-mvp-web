"""RPROD-02: no individual capture, child or mother identities in the report."""
from datetime import date
from typing import Literal
from pydantic import BaseModel, Field

RewindingMachine = Literal["BELOIT", "COPASA", "OVER"]


class ProductionTotals(BaseModel):
    bobbins: int = Field(ge=0)
    weight_kg: str
    metraje_total: str | None
    metraje_incomplete: bool


class PendingMaterial(BaseModel):
    code: None = None
    material: str
    unit: Literal["KG"] = "KG"
    quantity: str | None
    status: Literal["pending_link"] = "pending_link"
    expertus_eligible: Literal[False] = False


class RewindingProduct(BaseModel):
    article_code: str
    product: str
    production: ProductionTotals
    pending_materials: list[PendingMaterial]
    # Current P1-07 has no verified material identity. Pending amounts are
    # deliberately not exportable totals, not even when a recipe exists.
    expertus_material_totals: dict[str, str] = Field(default_factory=dict)
    notes: list[str] = Field(default_factory=list)


class RewindingShift(BaseModel):
    shift_code: str
    shift_name: str
    products: list[RewindingProduct]


class RewindingProductionReport(BaseModel):
    operating_date: date
    machine: RewindingMachine
    shifts: list[RewindingShift]
    notes: list[str] = Field(default_factory=list)
