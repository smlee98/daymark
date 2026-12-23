"""Prevent legacy ORM paths from seeing space-owned record details."""

import uuid

from sqlalchemy import FetchedValue, ForeignKey, Integer, event
from sqlalchemy.orm import Mapped, Session, declared_attr, mapped_column, with_loader_criteria


class ScopedRecord:
    work_item_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_items.id"))
    scope_version: Mapped[int] = mapped_column(Integer, server_default="0", server_onupdate=FetchedValue())

    @declared_attr.directive
    def __mapper_args__(cls):
        # The DB advances the version when a legacy record becomes scoped. A
        # legacy flush already holding the old object then updates zero rows.
        return {"version_id_col": cls.scope_version, "version_id_generator": False}


@event.listens_for(Session, "do_orm_execute")
def filter_legacy_records(state):
    if not state.execution_options.get("workspace_records") and (
        state.is_select or state.is_update or state.is_delete
    ):
        state.statement = state.statement.options(
            with_loader_criteria(ScopedRecord, lambda record: record.work_item_id.is_(None), include_aliases=True)
        )
