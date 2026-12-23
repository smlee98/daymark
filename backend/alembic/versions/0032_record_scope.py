"""Keep workspace-linked records out of all legacy paths."""

import sqlalchemy as sa
from alembic import op

revision = "0032_record_scope"
down_revision = "0031_migration_map"
branch_labels = depends_on = None

_DETAILS = (("summary", "work_summaries"), ("issue", "issues"), ("goal", "goals"))
_REFERENCES = (
    ("shares", ("kind", "item_id")),
    ("item_comments", ("kind", "item_id")),
    ("item_favorites", ("kind", "item_id")),
    ("scm_item_links", ("kind", "item_id")),
    ("scm_repo_links", ("kind", "item_id")),
    ("notifications", ("item_kind", "item_id")),
    ("work_links", ("a_kind", "a_id", "b_kind", "b_id")),
)


def upgrade() -> None:
    for _, table in _DETAILS:
        op.add_column(table, sa.Column("work_item_id", sa.UUID()))
        op.add_column(table, sa.Column("scope_version", sa.Integer(), nullable=False, server_default="0"))
        op.create_foreign_key(f"fk_{table}_work_item_id", table, "work_items", ["work_item_id"], ["id"])
        op.create_unique_constraint(f"uq_{table}_work_item_id", table, ["work_item_id"])

    association_exists = " OR ".join(
        f"EXISTS (SELECT 1 FROM {table} WHERE {kind_col} = TG_ARGV[0] AND {id_col} = OLD.id)"
        for table, columns in _REFERENCES
        for kind_col, id_col in zip(columns[::2], columns[1::2])
    )
    op.execute(f"""
        CREATE FUNCTION enforce_record_scope() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                IF OLD.work_item_id IS NOT NULL THEN
                    RAISE EXCEPTION 'Cannot delete a workspace record through its detail table' USING ERRCODE = '23514';
                END IF;
                RETURN OLD;
            END IF;
            IF TG_OP = 'UPDATE' THEN
                NEW.scope_version := OLD.scope_version;
                IF OLD.work_item_id IS NOT NULL THEN
                    IF NEW.work_item_id IS DISTINCT FROM OLD.work_item_id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
                        RAISE EXCEPTION 'Cannot reassign a workspace record detail' USING ERRCODE = '23514';
                    END IF;
                    RETURN NEW;
                ELSIF NEW.work_item_id IS NOT NULL THEN
                    IF {association_exists} THEN
                        RAISE EXCEPTION 'Legacy record associations require separate review' USING ERRCODE = '23514';
                    END IF;
                    NEW.scope_version := OLD.scope_version + 1;
                END IF;
            END IF;

            IF NEW.work_item_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM work_items AS w
                JOIN memberships AS m ON m.id = w.creator_membership_id AND m.workspace_id = w.workspace_id
                WHERE w.id = NEW.work_item_id AND w.kind = TG_ARGV[0] AND m.user_id = NEW.user_id
            ) THEN
                RAISE EXCEPTION 'Workspace record kind or owner does not match its detail' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $$;
    """)

    cases = " ".join(
        f"WHEN '{kind}' THEN SELECT work_item_id INTO scoped FROM {table} WHERE id = item FOR SHARE;"
        for kind, table in _DETAILS
    )
    op.execute(f"""
        CREATE FUNCTION assert_legacy_record_reference(kind text, item uuid) RETURNS void LANGUAGE plpgsql AS $$
        DECLARE scoped uuid;
        BEGIN
            CASE kind {cases} ELSE RETURN; END CASE;
            IF scoped IS NOT NULL THEN
                RAISE EXCEPTION 'Cannot attach legacy references to workspace records' USING ERRCODE = '23514';
            END IF;
        END;
        $$;
    """)
    op.execute("""
        CREATE FUNCTION enforce_legacy_record_reference() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE payload jsonb := to_jsonb(NEW);
        BEGIN
            PERFORM assert_legacy_record_reference(payload ->> TG_ARGV[0], CAST(payload ->> TG_ARGV[1] AS uuid));
            IF TG_NARGS = 4 THEN
                PERFORM assert_legacy_record_reference(payload ->> TG_ARGV[2], CAST(payload ->> TG_ARGV[3] AS uuid));
            END IF;
            RETURN NEW;
        END;
        $$;
    """)
    for kind, table in _DETAILS:
        op.execute(
            f"CREATE TRIGGER record_scope BEFORE INSERT OR UPDATE OR DELETE ON {table} "
            f"FOR EACH ROW EXECUTE FUNCTION enforce_record_scope('{kind}')"
        )
    for table, columns in _REFERENCES:
        args = ", ".join(f"'{column}'" for column in columns)
        op.execute(
            f"CREATE TRIGGER legacy_record_reference BEFORE INSERT OR UPDATE OF {', '.join(columns)} ON {table} "
            f"FOR EACH ROW EXECUTE FUNCTION enforce_legacy_record_reference({args})"
        )


def downgrade() -> None:
    for _, table in _DETAILS:
        if op.get_bind().scalar(sa.text(f"SELECT EXISTS (SELECT FROM {table} WHERE work_item_id IS NOT NULL)")):
            raise RuntimeError("Scoped records exist. Restore a compatible pre-upgrade backup instead.")
    for table, _ in _REFERENCES:
        op.execute(f"DROP TRIGGER legacy_record_reference ON {table}")
    for _, table in _DETAILS:
        op.execute(f"DROP TRIGGER record_scope ON {table}")
        op.drop_constraint(f"fk_{table}_work_item_id", table, type_="foreignkey")
        op.drop_constraint(f"uq_{table}_work_item_id", table, type_="unique")
        op.drop_column(table, "scope_version")
        op.drop_column(table, "work_item_id")
    op.execute("DROP FUNCTION enforce_legacy_record_reference()")
    op.execute("DROP FUNCTION assert_legacy_record_reference(text, uuid)")
    op.execute("DROP FUNCTION enforce_record_scope()")
