"""Build a local paper seed from the source TeX corpus (Pillow, XeLaTeX, Poppler)."""
import csv
import hashlib
import io
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops

DOCUMENT = r"\begin{document}"
OFFICIAL = re.compile(r"^(20\d\d)(新课标I{1,3}卷|新高考I{1,2}卷|全国[甲乙]卷|北京卷|天津卷|上海[春秋]考)")
MOCKS = {
    "杭州": "浙江", "绍兴": "浙江", "嘉兴": "浙江",
    "宁波": "浙江", "浙江省": "浙江", "温州": "浙江",
    "金华": "浙江", "南京": "江苏", "徐州": "江苏",
    "无锡": "江苏", "泰州": "江苏", "连云港": "江苏",
    "广州": "广东", "台州": "浙江", "衢丽湖": "浙江",
    "南昌": "江西", "武汉": "湖北", "湖北圆创": "湖北", "安徽": "安徽",
}


def arguments(text, pos, count):
    args = []
    for _ in range(count):
        while pos < len(text) and text[pos].isspace():
            pos += 1
        if text[pos:pos + 1] != "{":
            raise ValueError(f"expected argument near {text[pos:pos+50]!r}")
        start = pos + 1
        depth = 1
        for token in re.finditer(r"\\.|[{}]", text[start:], re.S):
            if token[0] == "{":
                depth += 1
            elif token[0] == "}":
                depth -= 1
                if not depth:
                    pos = start + token.end()
                    args.append(text[start:pos - 1])
                    break
        else:
            raise ValueError("unclosed argument")
    return args, pos


def replace(text, command, count, convert, optional=False):
    pattern = re.compile(r"\\" + command + r"(?![A-Za-z])" + (r"(?:\s*\[[^\]]*\])?" if optional else ""))
    parts = []
    cursor = 0
    while match := pattern.search(text, cursor):
        args, end = arguments(text, match.end(), count)
        parts.extend((text[cursor:match.start()], convert(*args)))
        cursor = end
    return "".join(parts) + text[cursor:]


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Importer:
    def __init__(self, source, out):
        self.source = source
        self.out = out
        (out / "images").mkdir(parents=True)
        self.graphics = {}

    def png(self, image):
        output = io.BytesIO()
        image.save(output, format="PNG")
        data = output.getvalue()
        filename = f"paper-{digest(data)[:24]}.png"
        (self.out / "images" / filename).write_bytes(data)
        return f"\n[[image:{filename}]]\n"

    def figure(self, name):
        if not name.strip():
            return ""
        if name not in self.graphics:
            path = next((p for p in (self.source / name, self.source / "figures" / name)
                         if p.is_file() and p.resolve().is_relative_to(self.source)), None)
            if path is None:
                raise ValueError(f"missing figure {name}")
            if path.suffix.lower() == ".pdf":
                with tempfile.TemporaryDirectory() as tmp:
                    prefix = str(Path(tmp) / "figure")
                    subprocess.run(["pdftoppm", "-r", "210", "-singlefile", "-png", str(path), prefix], check=True, capture_output=True)
                    with Image.open(prefix + ".png") as image:
                        self.graphics[name] = self.png(image.convert("RGB"))
            else:
                with Image.open(path) as image:
                    self.graphics[name] = self.png(image.convert("RGBA"))
        return self.graphics[name]

    def render_block(self, tex, preamble):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "block.tex"
            src.write_text(preamble + DOCUMENT + "\n\\pagestyle{empty}\\examfontsize\\noindent\n" + tex + "\n\\end{document}", encoding="utf-8")
            run = subprocess.run(["xelatex", "-no-shell-escape", "-halt-on-error", "-interaction=nonstopmode",
                                  "-output-directory=" + tmp, str(src)], cwd=self.source, capture_output=True)
            if run.returncode:
                raise ValueError(run.stdout.decode(errors="replace")[-1500:])
            prefix = str(Path(tmp) / "page")
            subprocess.run(["pdftoppm", "-r", "220", "-singlefile", "-png", str(src.with_suffix(".pdf")), prefix], check=True, capture_output=True)
            with Image.open(prefix + ".png") as image:
                rgb = image.convert("RGB")
                box = ImageChops.difference(rgb, Image.new("RGB", rgb.size, "white")).getbbox()
                if not box:
                    raise ValueError("blank table or diagram")
                return self.png(rgb.crop(box))

    def clean(self, text, preamble):
        text = re.sub(r"\\begin\{(tabular|tikzpicture)\}.*?\\end\{\1\}",
                      lambda m: self.render_block(m[0], preamble), text, flags=re.S)
        text = replace(text, "shgeometry", 2, lambda figure, body: self.figure(figure) + body)
        for macro in ("includegraphics", "shnativefig"):
            text = replace(text, macro, 1, self.figure, optional=True)
        for macro in ("questionimage", "shrightfig"):
            text = replace(text, macro, 2, lambda name, _: self.figure(name))
        for macro in ("subq", "shsub", "shfirstsub"):
            text = replace(text, macro, 2, lambda label, body: "\n" + label + " " + body + "\n")
        for macro in ("tallchoice", "textbf", "mbox"):
            text = replace(text, macro, 1, lambda value: value)
        text = replace(text, "gktcircled", 1, lambda n: chr(9311 + int(n)))
        text = replace(text, "raisebox", 2, lambda _, body: body)
        text = replace(text, "resizebox", 3, lambda _, __, body: body)
        for macro in ("vspace", "Needspace", "hspace"):
            text = replace(text, macro, 1, lambda _: "", optional=True)
        for macro in ("renewcommand", "setlength"):
            text = replace(text, macro, 2, lambda *_: "")
        pattern = re.compile(r"\\begin\{minipage\}(?:\[[^\]]*\])*")
        while match := pattern.search(text):
            _, end = arguments(text, match.end(), 1)
            text = text[:match.start()] + text[end:]
        text = re.sub(r"\\(?:begin|end)\{(?:minipage|center|tightcenter|shtable|shhalf)\}", "", text)
        text = re.sub(r"\\((?:begin|end)\{)sh(pmatrix|vmatrix|cases)\}", r"\\\1\2}", text)
        text = text.replace(r"\[", "$$").replace(r"\]", "$$").replace(r"\(", "$").replace(r"\)", "$")
        pieces = re.split(r"(\$\$.*?\$\$|\$(?:\\.|[^$])*\$)", text, flags=re.S)
        for i in range(0, len(pieces), 2):
            part = pieces[i]
            part = re.sub(r"\\blank\b", "@", part)
            part = re.sub(r"\\(?:par|newline)\b", "\n", part)
            part = re.sub(r"\\(?:noindent|centering|raggedright|smallskip|newpage|clearpage|shsingle|hfill|center|small|quad|qquad)\b", "", part)
            part = re.sub(r"\\[ ,;!]", " ", part)
            part = part.replace(r"\%", "%").replace(r"\&", "&")
            # The grouping of layout wrappers is disposable outside math.
            if r"\linsys" in part:
                # Preserve braces inside the cases body while discarding prose grouping.
                pos = 0
                converted = []
                for match in re.finditer(r"\\linsys\b", part):
                    if match.start() < pos:
                        continue
                    values, end = arguments(part, match.end(), 1)
                    converted.append(part[pos:match.start()].replace("{", "").replace("}", ""))
                    converted.append(r"$\begin{cases}" + values[0] + r"\end{cases}$")
                    pos = end
                part = "".join(converted) + part[pos:].replace("{", "").replace("}", "")
            else:
                part = part.replace("{", "").replace("}", "")
            pieces[i] = part
        for i in range(1, len(pieces), 2):
            pieces[i] = replace(pieces[i], "linsys", 1, lambda body: r"\begin{cases}" + body + r"\end{cases}")
            pieces[i] = re.sub(r"\\blank\b", lambda _: r"\underline{\quad\quad}", pieces[i])
            pieces[i] = re.sub(r"\\mathrm\{[^{}]*/[^{}]*\}", lambda m: m[0].replace("/", r'\char"2F '), pieces[i])
        result = re.sub(r"[ \t]+\n|\n[ \t]+", "\n", "".join(pieces))
        return re.sub(r"\n{3,}", "\n\n", result).strip()

    def paper(self, path, original_name):
        raw = re.sub(r"(?<!\\)%[^\n]*", "", path.read_text(encoding="utf-8-sig"))
        preamble, _, body = raw.partition(DOCUMENT)
        body = body.partition(r"\end{document}")[0]
        category = OFFICIAL.match(Path(original_name).stem)
        title = Path(original_name).stem.removesuffix("_空白卷").removesuffix("_数学")
        if category:
            year, region = int(category[1]), category[2]
        else:
            year = 2026
            region = next(value for key, value in MOCKS.items() if key in title)
        heading = re.search(r"\\examtitle\b", body)
        if heading and not category:
            title = arguments(body, heading.end(), 2)[0][0]
        paper_id = digest(original_name.encode())[:16]
        rows = []
        section = ""
        block_pattern = re.compile(r"\\examsection\b|\\shanswersection\b|\\begin\{(sq|examquestions|examanswers)\}(?:\s*\[start\s*=\s*(\d+)\])?")
        pos = 0
        while match := block_pattern.search(body, pos):
            pos = match.end()
            if match[0] == r"\examsection":
                values, pos = arguments(body, pos, 1)
                section = values[0].strip()
                continue
            if match[0] == r"\shanswersection":
                section = "三、解答题：解答应写出文字说明、证明过程或演算步骤。"
                continue
            env = match[1]
            if env == "sq":
                values, pos = arguments(body, pos, 1)
                start = int(values[0])
            else:
                start = int(match[2] or "1")
            end = body.index(r"\end{" + env + "}", pos)
            payload = body[pos:end]
            pos = end + len(env) + 6
            entries = [payload] if env == "sq" else re.split(r"\\item\b", payload)[1:]
            for number, entry in enumerate(entries, start):
                options = []
                try:
                    def choices(*values):
                        options.extend(self.clean(value, preamble) for value in values)
                        return ""
                    entry = replace(entry, "(?:fourchoices|twochoices|onechoices|graphchoicesoneline|graphchoices)", 4, choices)
                    stem = self.clean(entry, preamble)
                    if not stem or len(options) not in (0, 4):
                        raise ValueError("empty stem or malformed options")
                    for value in [stem, *options]:
                        if re.search(r"\\(?:begin\{(?:tabular|tikzpicture)|includegraphics|subq|fourchoices|questionimage)", value):
                            raise ValueError(f"unconverted command: {value}")
                    images = list(dict.fromkeys("images/" + name for value in [stem, *options]
                                                for name in re.findall(r"\[\[image:([-\w.]+)\]\]", value)))
                    kind = ("多选题" if re.search(r"多项|多选", section) else "单选题") if options else (
                        "填空题" if "填空" in section and env != "examanswers" else "解答题")
                    rows.append(dict(number=number, section=section, question=dict(
                        id=f"paper-{paper_id}-{number}", question_type=kind, difficulty=3,
                        stem=stem, options=options, image_paths=images, answer="", analysis="", note="",
                        analysis_image_paths=[], image_widths={}, image_path=images[0] if images else "",
                        knowledge_tags=[], learning_tags=[], method_tags=[], created_at="", source=f"{title} · 第{number}题")))
                except (ValueError, OSError, subprocess.CalledProcessError) as err:
                    raise ValueError(f"{path.name} 第{number}题: {err}") from err
        if [r["number"] for r in rows] != list(range(1, len(rows) + 1)) or not 18 <= len(rows) <= 23:
            raise ValueError(f"{path.name}: unexpected question numbers {[r['number'] for r in rows]}")
        return dict(id=paper_id, title=title, year=year, region=region,
                    kind="official" if category else "mock", source_file=original_name, rows=rows)


def main():
    source, destination = map(lambda arg: Path(arg).resolve(), sys.argv[1:3])
    requested = sys.argv[3:]
    if destination.exists():
        raise SystemExit(f"Destination already exists: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        staging = Path(tmp) / "papers"
        importer = Importer(source, staging)
        files = [p for p in sorted(source.glob("*.tex")) if p.stem != "2027高考全国1卷" and DOCUMENT in p.read_text(encoding="utf-8-sig")]
        if requested:
            files = [source / name for name in requested]
        ledger = source / "套卷收录台账.csv"
        original_names = {}
        if ledger.is_file():
            with ledger.open(encoding="utf-8-sig", newline="") as records:
                original_names = {row["现文件路径"]: row["原文件名"] for row in csv.DictReader(records)}
            if not requested:
                files.extend(source / name for name in original_names if Path(name).parent == Path("模拟卷"))
        papers = []
        errors = []
        for path in files:
            try:
                relative = path.relative_to(source).as_posix()
                original = original_names.get(relative, path.name)
                if original == "2027高考全国1卷.tex":
                    continue
                importer.source = path.parent
                importer.graphics.clear()
                paper = importer.paper(path, original)
                papers.append(paper)
                print(paper["title"], len(paper["rows"]), flush=True)
            except (ValueError, StopIteration) as err:
                errors.append(str(err))
        if errors:
            raise SystemExit("\n".join(errors))
        (staging / "catalog.json").write_text(json.dumps(papers, ensure_ascii=False, indent=2), encoding="utf-8")
        staging.rename(destination)


if __name__ == "__main__":
    main()
