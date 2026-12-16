"""P132: actual PG17 migration order: published v1 -> 0038/0039/0040.
All databases here are disposable *_test. Never access production.
"""
import contextlib
import io
import unittest
from uuid import uuid4

from app.ephemeral_db import create_database, drop_database, connect
from app.p111_recipe_policy import recipe_codes
from app.seed.bundle import load_bundle
from app.seed import reference
from migrate import apply, read_migrations


class P132ProductionLikeMigrationTests(unittest.TestCase):
    def setUp(self):
        self.name = f"vinto_p132_preflight_{uuid4().hex[:12]}_test"
        create_database(self.name)
        self.addCleanup(drop_database, self.name)
        self.connection = connect(self.name)
        self.addCleanup(self.connection.close)

    def test_existing_published_v1_migrates_to_v2_and_covers_all_recipes(self):
        c = self.connection
        migrations = read_migrations()
        self.assertEqual(len(migrations), 40)
        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations[:37])
        reference.apply(c, load_bundle())
        original = c.execute(
            """SELECT fv.id, fv.definition_checksum, fv.status FROM vinto_config.form_version fv
               JOIN vinto_config.form f ON f.id=fv.form_id
               WHERE f.code='VINTO-P1-32' AND fv.version_number=1"""
        ).fetchone()
        self.assertIsNotNone(original)
        self.assertEqual(original[2], "published")

        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations)
        rows = c.execute(
            """SELECT fv.version_number, fv.status, fv.definition_checksum
               FROM vinto_config.form_version fv JOIN vinto_config.form f ON f.id=fv.form_id
               WHERE f.code='VINTO-P1-32' ORDER BY fv.version_number"""
        ).fetchall()
        self.assertEqual([(x[0],x[1]) for x in rows], [(1,"published"),(2,"published")])
        self.assertEqual(rows[0][2], original[1])
        self.assertEqual(c.execute("SELECT count(*) FROM vinto_master.article WHERE active").fetchone()[0] > 0, True)
        keys = {code for material in recipe_codes().values() for code in material}
        master = dict(c.execute(
            """SELECT a.code, (a.is_material AND a.active AND u.active) FROM vinto_master.article a
               JOIN LATERAL (
                 SELECT av.unit_id FROM vinto_master.article_version av WHERE av.article_id=a.id
                 ORDER BY av.version_number DESC LIMIT 1
               ) latest ON true JOIN vinto_master.unit u ON u.id=latest.unit_id
               WHERE a.code=ANY(%s)""", (list(keys),)
        ).fetchall())
        missing = sorted(code for code in keys if not master.get(code))
        self.assertEqual(missing, [], f"Recipe codes missing or unusable in master: {missing[:15]}")
        fields = dict(c.execute(
            """SELECT fd.key, fd.required FROM vinto_config.field_definition fd
               JOIN vinto_config.form_version fv ON fv.id=fd.form_version_id
               JOIN vinto_config.form f ON f.id=fv.form_id
               WHERE f.code='VINTO-P1-32' AND fv.version_number=2
               AND fd.field_group_id IS NOT NULL"""
        ).fetchall())
        self.assertEqual(fields.get("consumo_turno_um"), True)
        self.assertEqual(fields.get("unidad_medida"), True)
        self.assertEqual(fields.get("caudal_ml_min"), False)
        self.assertNotIn("consumo_turno_kg", fields)
        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations)
        self.assertEqual(c.execute("SELECT count(*) FROM vinto_config.form_version fv JOIN vinto_config.form f ON f.id=fv.form_id WHERE f.code='VINTO-P1-32'").fetchone()[0], 2)


if __name__ == "__main__":
    unittest.main()
