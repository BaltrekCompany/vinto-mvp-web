"""Presentation metadata from the same published version as a signed offline definition.

No new authority or capture fields: keys, types, units and required flags remain
the responsibility of capture_service. Historical signed packages stay valid.
"""


def published_presentation(connection, version_id):
    name = connection.execute(
        "SELECT name FROM vinto_config.form_version WHERE id=%s", (version_id,)
    ).fetchone()[0]
    fields = dict(connection.execute(
        "SELECT id, label FROM vinto_config.field_definition WHERE form_version_id=%s",
        (version_id,),
    ).fetchall())
    groups = dict(connection.execute(
        "SELECT id, label FROM vinto_config.field_group WHERE form_version_id=%s",
        (version_id,),
    ).fetchall())
    return name, fields, groups
