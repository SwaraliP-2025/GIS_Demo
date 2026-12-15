import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from gdb_worker import extract_geodatabase


class GeodatabaseArchiveTests(unittest.TestCase):
    def create_archive(self, base, entries):
        archive = Path(base) / "dataset.zip"
        with zipfile.ZipFile(archive, "w") as zipped:
            for name, content in entries:
                zipped.writestr(name, content)
        return archive

    def test_extracts_complete_geodatabase_with_parent_directory(self):
        with tempfile.TemporaryDirectory() as temp:
            archive = self.create_archive(temp, [
                ("export/Parcels.gdb/a00000001.gdbtable", b"table"),
                ("export/Parcels.gdb/a00000001.gdbtablx", b"index"),
                ("export/Parcels.gdb/a00000001.gdbindexes", b"support"),
            ])
            destination = Path(temp) / "extracted"
            gdb_path = extract_geodatabase(archive, destination)
            self.assertEqual(gdb_path.name, "Parcels.gdb")
            self.assertEqual(
                (gdb_path / "a00000001.gdbtable").read_bytes(),
                b"table",
            )
            self.assertTrue((gdb_path / "a00000001.gdbindexes").is_file())

    def test_rejects_missing_geodatabase_index_file(self):
        with tempfile.TemporaryDirectory() as temp:
            archive = self.create_archive(temp, [
                ("Parcels.gdb/a00000001.gdbtable", b"table"),
            ])
            with self.assertRaisesRegex(ValueError, "incomplete"):
                extract_geodatabase(archive, Path(temp) / "extracted")

    def test_rejects_multiple_geodatabases(self):
        with tempfile.TemporaryDirectory() as temp:
            archive = self.create_archive(temp, [
                ("A.gdb/a.gdbtable", b"table"),
                ("A.gdb/a.gdbtablx", b"index"),
                ("B.gdb/b.gdbtable", b"table"),
                ("B.gdb/b.gdbtablx", b"index"),
            ])
            with self.assertRaisesRegex(ValueError, "exactly one"):
                extract_geodatabase(archive, Path(temp) / "extracted")

    def test_rejects_zip_path_traversal(self):
        with tempfile.TemporaryDirectory() as temp:
            archive = self.create_archive(temp, [
                ("Parcels.gdb/a.gdbtable", b"table"),
                ("Parcels.gdb/a.gdbtablx", b"index"),
                ("../outside.txt", b"unsafe"),
            ])
            with self.assertRaisesRegex(ValueError, "unsafe file path"):
                extract_geodatabase(archive, Path(temp) / "extracted")
            self.assertFalse((Path(temp) / "outside.txt").exists())


if __name__ == "__main__":
    unittest.main()
