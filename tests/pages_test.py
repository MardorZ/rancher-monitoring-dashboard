"""Offline checks for the GitHub Pages distribution. Run after building the catalog."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('pages', root / 'scripts/pages.py')
pages = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pages)
version = json.loads((root / 'src/plugin.json').read_text())['version']
name = pages.CHART
source = root / 'dist/catalog/plugin'
archive = f'{name}-{version}.tgz'


class PagesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # The local and published tarballs may legitimately have different timestamps.
        # Always compare this local catalog with a site built from that same catalog.
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.addClassCleanup(setattr, pages, 'SITE', pages.SITE)
        pages.SITE = Path(temp.name) / 'site'
        pages.build({version: (source / name / archive, source / archive)})

    def test_exact_package_and_fallback_files(self):
        public = pages.SITE / 'extensions' / name
        self.assertEqual((public / f'{version}.tgz').read_bytes(), (source / archive).read_bytes())
        for path, data in pages.files(source / archive, version).items():
            self.assertEqual((public / version / path).read_bytes(), data)

    def test_chart_is_stable_and_does_not_change_docker(self):
        original = source / name / archive
        expected = pages.SITE / 'charts' / archive
        with tempfile.TemporaryDirectory() as tmp:
            rebuilt = Path(tmp) / archive
            pages.package(original, rebuilt, version)
            self.assertEqual(expected.read_bytes(), rebuilt.read_bytes())
        self.assertIn(b'.svc:8080', pages.files(original, name)['values.yaml'])
        self.assertNotIn(b'.svc:8080', pages.files(expected, name)['values.yaml'])
        self.assertIn(pages.BASE.encode(), pages.files(expected, name)['values.yaml'])

    def test_bad_release_hash_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / archive).write_bytes(b'changed')
            checksum = hashlib.sha256(b'original').hexdigest()
            (folder / 'SHA256SUMS').write_text(f'{checksum}  ./{archive}\n')
            with self.assertRaisesRegex(ValueError, 'Invalid checksum'):
                pages.release_files(folder, version)

    def test_homepage_and_index(self):
        home = (pages.SITE / 'index.html').read_text()
        self.assertIn(f'value="{pages.BASE}/"', home)
        self.assertIn(f'v{version}', home)
        self.assertIn(f'{pages.BASE}/charts/{archive}', (pages.SITE / 'index.yaml').read_text())

    def test_chart_icons_are_fetchable_without_inline_data(self):
        logo = (root / 'src/icon.png').read_bytes()
        self.assertTrue(logo.startswith(b'\x89PNG\r\n\x1a\n'))
        self.assertEqual((source / 'icon.png').read_bytes(), logo)
        self.assertEqual((pages.SITE / 'icon.png').read_bytes(), logo)
        for folder, icon in [(source / name, f'http://rancher-{name}-svc.cattle-ui-plugin-system.svc:8080/plugin/icon.png'),
                             (pages.SITE / 'charts', pages.ICON)]:
            meta = pages.yaml.safe_load(pages.files(folder / archive, name)['Chart.yaml'])
            self.assertEqual(meta['icon'], icon)
            self.assertEqual(meta['description'], json.loads((root / 'src/plugin.json').read_text())['description'])
        index = pages.yaml.safe_load((pages.SITE / 'index.yaml').read_text())
        self.assertEqual(index['entries'][name][0]['icon'], pages.ICON)


if __name__ == '__main__':
    unittest.main()
