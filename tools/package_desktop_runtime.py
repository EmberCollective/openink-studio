"""Stage and verify the self-contained Windows public runtime for Tauri NSIS builds."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OCR_MODEL_FILES = (
    'ch_PP-OCRv5_det_server.onnx',
    'ch_PP-OCRv5_rec_server.onnx',
)
REQUIRED_VC_DLLS = (
    'msvcp140.dll',
    'vcruntime140.dll',
    'vcruntime140_1.dll',
)
REQUIRED_AUTOTRACE_FILES = (
    'autotrace.exe',
    'zlib1.dll',
    'libpng16-16.dll',
)
REQUIRED_HELPERS = (
    'trace_import.py',
    'paper_background.py',
    'handwriting_import.py',
    'handwriting_paths.py',
    'render_font.py',
)
MIN_OCR_MODEL_BYTES = 1_000_000
STDLIB_EXCLUDED_DIRS = {
    'site-packages',
    '__pycache__',
    'test',
    'tests',
    'idlelib',
    'tkinter',
    'turtledemo',
    'ensurepip',
    'venv',
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def clean_windows_env(
    *,
    isolated_dir: Path | None = None,
    keep_network: bool = False,
    extra: dict[str, str] | None = None,
) -> dict[str, str]:
    """Return a minimal Windows environment that cannot mask missing bundled deps."""
    sysroot = os.environ.get('SystemRoot') or os.environ.get('WINDIR') or r'C:\Windows'
    temp_dir = str(isolated_dir) if isolated_dir else os.environ.get('TEMP', tempfile.gettempdir())
    env: dict[str, str] = {
        'SystemRoot': sysroot,
        'WINDIR': sysroot,
        'COMSPEC': os.environ.get('COMSPEC', f'{sysroot}\\System32\\cmd.exe'),
        'PATH': f'{sysroot}\\System32;{sysroot}',
        'PATHEXT': os.environ.get('PATHEXT', '.COM;.EXE;.BAT;.CMD'),
        'TEMP': temp_dir,
        'TMP': temp_dir,
    }
    if isolated_dir:
        env['LOCALAPPDATA'] = str(isolated_dir / 'localappdata')
        env['APPDATA'] = str(isolated_dir / 'appdata')
        env['USERPROFILE'] = str(isolated_dir / 'profile')
    else:
        for key in ('LOCALAPPDATA', 'APPDATA', 'USERPROFILE'):
            if key in os.environ:
                env[key] = os.environ[key]
    if keep_network:
        for key in (
            'HTTP_PROXY',
            'HTTPS_PROXY',
            'NO_PROXY',
            'http_proxy',
            'https_proxy',
            'no_proxy',
            'SSL_CERT_FILE',
            'SSL_CERT_DIR',
        ):
            if key in os.environ:
                env[key] = os.environ[key]
    if extra:
        env.update(extra)
    return env


def build_tauri_runtime_config(
    runtime_dir: Path,
    autotrace_dir: Path,
    ocr_models_dir: Path | None = None,
) -> dict:
    resources: dict[str, str] = {
        'helpers/': 'helpers/',
        str(runtime_dir.resolve()): 'python/',
        str(autotrace_dir.resolve()): 'autotrace/',
    }
    if ocr_models_dir is not None:
        resources[str(ocr_models_dir.resolve())] = 'ocr-models/'
    return {'bundle': {'resources': resources}}


def stage_autotrace(source_dir: Path, dest_dir: Path) -> list[str]:
    if not source_dir.is_dir():
        raise RuntimeError(f'AutoTrace directory does not exist: {source_dir}')
    if dest_dir.exists():
        shutil.rmtree(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    copied: list[str] = []
    for entry in sorted(source_dir.iterdir()):
        if not entry.is_file():
            continue
        lower = entry.name.lower()
        if lower == 'autotrace.exe' or lower.endswith('.dll'):
            shutil.copy2(entry, dest_dir / entry.name)
            copied.append(entry.name)
    missing = [name for name in REQUIRED_AUTOTRACE_FILES if not (dest_dir / name).is_file()]
    if missing:
        raise RuntimeError(f'AutoTrace staging missing required files: {", ".join(missing)}')
    if sys.platform == 'win32':
        with tempfile.TemporaryDirectory(prefix='openink-autotrace-check-') as tmp:
            subprocess.run(
                [str(dest_dir / 'autotrace.exe'), '--version'],
                check=True,
                env=clean_windows_env(isolated_dir=Path(tmp)),
                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
            )
    return copied


def stage_python(dest_dir: Path, requirements_path: Path) -> dict[str, str]:
    if sys.platform != 'win32':
        raise RuntimeError('Windows Python is required to stage the Windows runtime')
    if not requirements_path.is_file():
        raise RuntimeError(f'Missing requirements file: {requirements_path}')
    if dest_dir.exists():
        shutil.rmtree(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)

    base = Path(sys.base_prefix)
    dll_tag = f'python{sys.version_info.major}{sys.version_info.minor}'
    for name in ('python.exe', 'python3.dll', f'{dll_tag}.dll'):
        source = base / name
        if not source.is_file():
            raise RuntimeError(f'Missing Python runtime file: {source}')
        shutil.copy2(source, dest_dir / name)
    if (base / 'LICENSE.txt').is_file():
        shutil.copy2(base / 'LICENSE.txt', dest_dir / 'LICENSE.txt')

    sys32 = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32'
    for name in REQUIRED_VC_DLLS:
        candidate = sys32 / name if (sys32 / name).is_file() else base / name
        if not candidate.is_file():
            raise RuntimeError(f'Missing VC++ runtime DLL required for bundled helpers: {name}')
        shutil.copy2(candidate, dest_dir / name)

    shutil.copytree(
        base / 'DLLs',
        dest_dir / 'DLLs',
        dirs_exist_ok=True,
        ignore=shutil.ignore_patterns('__pycache__', '*.pdb', 'tcl*', 'tk*', '_tkinter*'),
    )
    with zipfile.ZipFile(dest_dir / f'{dll_tag}.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
        for source in (base / 'Lib').rglob('*'):
            relative = source.relative_to(base / 'Lib')
            if (
                source.is_file()
                and not set(relative.parts).intersection(STDLIB_EXCLUDED_DIRS)
                and source.suffix in ('.py', '.txt', '.json', '.pem')
            ):
                archive.write(source, relative.as_posix())

    packages = dest_dir / 'Lib' / 'site-packages'
    packages.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            sys.executable,
            '-m',
            'pip',
            'install',
            '--no-cache-dir',
            '--target',
            str(packages),
            '-r',
            str(requirements_path),
        ],
        check=True,
    )
    for cache_dir in list(packages.rglob('__pycache__')):
        if cache_dir.is_dir():
            shutil.rmtree(cache_dir)
    for compiled in list(packages.rglob('*.pyc')) + list(packages.rglob('*.pyo')):
        compiled.unlink(missing_ok=True)
    for scripts_dir in ('bin', 'Scripts'):
        target = packages / scripts_dir
        if target.is_dir():
            shutil.rmtree(target)

    (dest_dir / f'{dll_tag}._pth').write_text(
        f'{dll_tag}.zip\nDLLs\nLib/site-packages\n.\nimport site\n',
        encoding='utf-8',
    )

    with tempfile.TemporaryDirectory(prefix='openink-python-check-') as tmp:
        probe = (
            'import json, PIL, fitz, pymupdf, numpy, cv2, onnxruntime; '
            'from rapidocr import RapidOCR; '
            'print(json.dumps({'
            '"python": __import__("sys").version.split()[0], '
            '"PIL": PIL.__version__, '
            '"pymupdf": getattr(pymupdf, "__version__", "bundled"), '
            '"numpy": numpy.__version__, '
            '"cv2": cv2.__version__, '
            '"onnxruntime": onnxruntime.__version__'
            '}))'
        )
        run = subprocess.run(
            [str(dest_dir / 'python.exe'), '-c', probe],
            check=True,
            capture_output=True,
            text=True,
            env=clean_windows_env(isolated_dir=Path(tmp)),
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
        )
    return json.loads(run.stdout.strip())


def ensure_ocr_models(
    python_exe: Path,
    source_models_dir: Path,
    dest_models_dir: Path,
    *,
    download: bool,
) -> dict[str, str]:
    source_models_dir.mkdir(parents=True, exist_ok=True)
    missing = [
        name
        for name in OCR_MODEL_FILES
        if not (source_models_dir / name).is_file()
        or (source_models_dir / name).stat().st_size < MIN_OCR_MODEL_BYTES
    ]
    if missing:
        if not download:
            raise RuntimeError(f'Missing OCR model files in {source_models_dir}: {", ".join(missing)}')
        last_error: Exception | None = None
        for attempt in range(1, 4):
            try:
                with tempfile.TemporaryDirectory(prefix='openink-ocr-download-') as tmp:
                    subprocess.run(
                        [
                            str(python_exe),
                            str(ROOT / 'desktop/helpers/setup_handwriting.py'),
                            '--models',
                            str(source_models_dir),
                        ],
                        check=True,
                        env=clean_windows_env(isolated_dir=Path(tmp), keep_network=True),
                        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
                    )
                last_error = None
                break
            except Exception as exc:
                last_error = exc
                if attempt < 3:
                    time.sleep(5 * attempt)
        if last_error is not None:
            raise last_error
    if dest_models_dir.resolve() != source_models_dir.resolve():
        if dest_models_dir.exists():
            shutil.rmtree(dest_models_dir)
        dest_models_dir.mkdir(parents=True, exist_ok=True)
        for name in OCR_MODEL_FILES:
            src = source_models_dir / name
            if not src.is_file() or src.stat().st_size < MIN_OCR_MODEL_BYTES:
                raise RuntimeError(f'Invalid or missing OCR model after download: {src}')
            shutil.copy2(src, dest_models_dir / name)
    digests: dict[str, str] = {}
    for name in OCR_MODEL_FILES:
        model_path = dest_models_dir / name
        if not model_path.is_file() or model_path.stat().st_size < MIN_OCR_MODEL_BYTES:
            raise RuntimeError(f'Invalid or missing staged OCR model: {model_path}')
        digests[name] = sha256_file(model_path)
    return digests


def locate_app_root(install_dir: Path) -> Path:
    if (install_dir / 'openink-studio.exe').is_file():
        return install_dir
    matches = list(install_dir.rglob('openink-studio.exe'))
    if len(matches) != 1:
        raise RuntimeError(f'Expected exactly one openink-studio.exe under {install_dir}, found {len(matches)}')
    return matches[0].parent


def check_extracted_layout(install_dir: Path) -> Path:
    app_root = locate_app_root(install_dir)
    required_paths = [
        app_root / 'openink-studio.exe',
        *(app_root / 'helpers' / name for name in REQUIRED_HELPERS),
        app_root / 'python' / 'python.exe',
        *(app_root / 'python' / name for name in REQUIRED_VC_DLLS),
        *(app_root / 'autotrace' / name for name in REQUIRED_AUTOTRACE_FILES),
        *(app_root / 'ocr-models' / name for name in OCR_MODEL_FILES),
    ]
    missing = [str(p.relative_to(app_root)) for p in required_paths if not p.is_file()]
    if missing:
        raise RuntimeError(f'Extracted installer missing required runtime files: {", ".join(missing)}')
    for item in install_dir.rglob('*'):
        rel = item.relative_to(install_dir)
        if item.is_file() and (item.suffix.lower() == '.gfont' or 'private' in {p.lower() for p in rel.parts}):
            raise RuntimeError(f'Forbidden private asset found in public installer: {rel.as_posix()}')
    return app_root


def verify_extracted_install(install_dir: Path) -> dict:
    app_root = check_extracted_layout(install_dir)
    report: dict = {'app_root': str(app_root), 'checks': ['layout', 'public-boundary']}
    if sys.platform != 'win32':
        return report

    python_exe = app_root / 'python' / 'python.exe'
    autotrace_exe = app_root / 'autotrace' / 'autotrace.exe'
    helpers_dir = app_root / 'helpers'
    creationflags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)

    with tempfile.TemporaryDirectory(prefix='openink-install-smoke-') as tmp_str:
        tmp = Path(tmp_str)
        env = clean_windows_env(isolated_dir=tmp)

        subprocess.run([str(autotrace_exe), '--version'], check=True, env=env, creationflags=creationflags)
        report['checks'].append('autotrace-version')

        sample_png = tmp / 'sample.png'
        make_sample = (
            'from PIL import Image, ImageDraw; '
            'import fitz, pymupdf, numpy, cv2, onnxruntime; '
            'from rapidocr import RapidOCR; '
            'img = Image.new("RGB", (240, 120), "white"); '
            'draw = ImageDraw.Draw(img); '
            'draw.line([(30, 60), (210, 60)], fill="black", width=6); '
            'draw.line([(120, 20), (120, 100)], fill="black", width=6); '
            f'img.save(r"{sample_png}"); '
            'print("imports-ok")'
        )
        subprocess.run([str(python_exe), '-c', make_sample], check=True, env=env, creationflags=creationflags)
        report['checks'].append('python-imports')

        traced_svg = tmp / 'traced.svg'
        subprocess.run(
            [
                str(python_exe),
                str(helpers_dir / 'trace_import.py'),
                str(sample_png),
                str(traced_svg),
                '--autotrace',
                str(autotrace_exe),
            ],
            check=True,
            env=env,
            creationflags=creationflags,
        )
        svg_text = traced_svg.read_text(encoding='utf-8')
        if '<path' not in svg_text:
            raise RuntimeError('AutoTrace centerline smoke test produced SVG without <path>')
        report['checks'].append('trace-import-svg')

        req_path = tmp / 'handwriting-req.json'
        res_path = tmp / 'handwriting-res.json'
        req_path.write_text(
            json.dumps(
                {
                    'path': str(sample_png),
                    'model_dir': None,
                    'preview_only': False,
                    'options': {
                        'page': 1,
                        'dpi': 300,
                        'threshold': 180,
                        'conservative': False,
                        'autotrace_path': str(autotrace_exe),
                        'python_path': str(python_exe),
                        'tolerance_mm': 0.02,
                        'filter_iterations': 4,
                        'error_threshold': 2.0,
                        'line_threshold': 1.0,
                        'despeckle_level': 0,
                    },
                }
            ),
            encoding='utf-8',
        )
        subprocess.run(
            [str(python_exe), str(helpers_dir / 'handwriting_import.py'), str(req_path), str(res_path)],
            check=True,
            env=env,
            creationflags=creationflags,
        )
        payload = json.loads(res_path.read_text(encoding='utf-8'))
        if 'candidates' not in payload or payload.get('page_count') != 1:
            raise RuntimeError(f'Unexpected handwriting_import smoke result keys: {sorted(payload)}')
        report['checks'].append('handwriting-offline-ocr-models')

    return report


def cmd_stage(args: argparse.Namespace) -> None:
    stage_dir = args.stage.resolve()
    stage_dir.mkdir(parents=True, exist_ok=True)
    runtime_dir = stage_dir / 'python'
    autotrace_dir = stage_dir / 'autotrace'
    ocr_models_stage = stage_dir / 'ocr-models'

    autotrace_files = stage_autotrace(args.autotrace.resolve(), autotrace_dir)
    versions = stage_python(runtime_dir, args.requirements.resolve())
    ocr_digests = ensure_ocr_models(
        runtime_dir / 'python.exe',
        args.ocr_models.resolve(),
        ocr_models_stage,
        download=args.download_models,
    )
    config = build_tauri_runtime_config(runtime_dir, autotrace_dir, ocr_models_stage)
    config_path = stage_dir / 'tauri-runtime.json'
    config_path.write_text(json.dumps(config, indent=2) + '\n', encoding='utf-8')
    metadata = {
        'runtime': str(runtime_dir),
        'autotrace_files': autotrace_files,
        'versions': versions,
        'ocr_models_sha256': ocr_digests,
        'tauri_config': str(config_path),
    }
    (stage_dir / 'versions.json').write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(metadata, indent=2))


def cmd_verify_installer(args: argparse.Namespace) -> None:
    report = verify_extracted_install(args.install_dir.resolve())
    print(json.dumps(report, indent=2))


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest='command', required=True)

    stage = subparsers.add_parser('stage', help='Stage Python, AutoTrace, and OCR models for Tauri NSIS build')
    stage.add_argument('--autotrace', type=Path, required=True, help='Directory containing autotrace.exe and DLLs')
    stage.add_argument('--stage', type=Path, default=ROOT / '.cache/runtime-public', help='Staging output directory')
    stage.add_argument(
        '--ocr-models',
        type=Path,
        default=ROOT / '.cache/ocr-models',
        help='Cache/source directory for PP-OCRv5 server ONNX models',
    )
    stage.add_argument(
        '--requirements',
        type=Path,
        default=ROOT / 'desktop/helpers/requirements-handwriting.txt',
        help='Requirements file installed into bundled site-packages',
    )
    stage.add_argument('--download-models', action='store_true', help='Download missing PP-OCRv5 ONNX models')
    stage.set_defaults(func=cmd_stage)

    verify = subparsers.add_parser('verify-installer', help='Verify extracted NSIS installer contents and runtime')
    verify.add_argument('--install-dir', type=Path, required=True, help='Directory containing extracted installer files')
    verify.set_defaults(func=cmd_verify_installer)

    args = parser.parse_args(argv)
    args.func(args)


if __name__ == '__main__':
    main()
