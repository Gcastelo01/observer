"""Junta os arquivos de src/ em um painel.html único, que funciona sem internet."""
from pathlib import Path
import html
a = Path(__file__).resolve().parent
ler = lambda n: (a / n).read_text(encoding="utf-8")
s = ler("pagina.html")
s = s.replace("/*FABRICANTES*/", ler("fabricantes.txt").replace("</", "< /"))
s = s.replace("/*ANALISE*/", ler("analise.js")).replace("/*PAINEL*/", ler("painel.js"))
(a.parent / "painel.html").write_text(s, encoding="utf-8")
print("painel.html:", len(s) // 1024, "KB")
