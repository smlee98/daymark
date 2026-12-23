"""공유/사용자 검색 스키마."""

import uuid

from pydantic import BaseModel


class ShareCreate(BaseModel):
    kind: str  # summary | issue | goal
    item_id: uuid.UUID
    recipient_id: uuid.UUID


class Recipient(BaseModel):
    share_id: str
    user_id: str
    display_name: str


class HiddenUpdate(BaseModel):
    hidden: bool


class UserBrief(BaseModel):
    id: str
    display_name: str
