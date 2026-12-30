"""Unit tests for public Windows desktop runtime staging and installer checks."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

import package_desktop_runtime as packager


class PackageDesktopRuntimeTests(unittest.TestCase):
    def test_clean_windows_env_strips_python_and_openink_overrides(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = packager.clean_windows_env(isolated_dir=Path(tmp))
            for forbidden in (
                'PYTHONPATH',
                'PYTHONHOME',
                'OPENINK_PYTHON_MODULES',
                'OPENINK_OCR_MODELS',
                'OPENINK_RESOURCE_DIR',
                'VIRTUAL_ENV',
            ):
                self.assertNotIn(forbidden, env)
            self.assertIn('System32', env['PATH'])
            self.assertTrue(env['LOCALAPPDATA'].startswith(tmp))

    def test_build_tauri_runtime_config_maps_expected_directories(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            cfg = packager.build_tauri_runtime_config(
                base / 'python',
                base / 'autotrace',
                base / 'ocr-models',
            )
            resources = cfg['bundle']['resources']
            self.assertEqual(resources['helpers/'], 'helpers/')
            self.assertEqual(resources[str((base / 'python').resolve())], 'python/')
            self.assertEqual(resources[str((base / 'autotrace').resolve())], 'autotrace/')
            self.assertEqual(resources[str((base / 'ocr-models').resolve())], 'ocr-models/')

    def test_stage_autotrace_copies_only_exe_and_dlls_and_checks_required_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / 'raw'
            dst = Path(tmp) / 'staged'
            src.mkdir()
            (src / '$PLUGINSDIR').mkdir()
            (src / '$PLUGINSDIR' / 'helper.dll').write_bytes(b'ignore')
            (src / 'uninstall.exe').write_bytes(b'ignore')
            (src / 'autotrace.exe').write_bytes(b'exe')
            (src / 'zlib1.dll').write_bytes(b'z')
            (src / 'libpng16-16.dll').write_bytes(b'p')
            (src / 'libautotrace-3.dll').write_bytes(b'a')

            with patch.object(packager.subprocess, 'run') as mocked_run:
                copied = packager.stage_autotrace(src, dst)
                self.assertEqual(
                    sorted(copied),
                    ['autotrace.exe', 'libautotrace-3.dll', 'libpng16-16.dll', 'zlib1.dll'],
                )
                self.assertFalse((dst / 'uninstall.exe').exists())
                self.assertFalse((dst / '$PLUGINSDIR').exists())
                if sys.platform == 'win32':
                    mocked_run.assert_called_once()

            (src / 'zlib1.dll').unlink()
            with self.assertRaises(RuntimeError):
                packager.stage_autotrace(src, dst)

    def test_check_extracted_layout_validates_files_and_public_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'install'
            (root / 'helpers').mkdir(parents=True)
            (root / 'python').mkdir(parents=True)
            (root / 'autotrace').mkdir(parents=True)
            (root / 'ocr-models').mkdir(parents=True)
            (root / 'openink-studio.exe').write_bytes(b'app')
            for name in packager.REQUIRED_HELPERS:
                (root / 'helpers' / name).write_text('# ok\n', encoding='utf-8')
            (root / 'python' / 'python.exe').write_bytes(b'py')
            for name in packager.REQUIRED_VC_DLLS:
                (root / 'python' / name).write_bytes(b'dll')
            for name in packager.REQUIRED_AUTOTRACE_FILES:
                (root / 'autotrace' / name).write_bytes(b'at')
            for name in packager.OCR_MODEL_FILES:
                (root / 'ocr-models' / name).write_bytes(b'onnx')

            self.assertEqual(packager.check_extracted_layout(root), root)

            (root / 'sample.gfont').write_bytes(b'secret')
            with self.assertRaises(RuntimeError):
                packager.check_extracted_layout(root)
            (root / 'sample.gfont').unlink()

            (root / 'python' / 'msvcp140.dll').unlink()
            with self.assertRaises(RuntimeError):
                packager.check_extracted_layout(root)


if __name__ == '__main__':
    unittest.main()
