"""항목 연결(매핑) 스키마."""

import uuid

from pydantic import BaseModel


class LinkCreate(BaseModel):
    a_kind: str  # summary | issue | goal
    a_id: uuid.UUID
    b_kind: str
    b_id: uuid.UUID


class LinkedItem(BaseModel):
    link_id: str
    kind: str          # summary | issue | goal
    id: str
    label: str
    status: str | None = None
