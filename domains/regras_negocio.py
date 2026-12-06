"""Fonte única das regras de negócio de hostname, série e MacBook.

O AGENTS.md (raiz) descreve as regras; este módulo é onde elas moram em código. Os demais módulos
(`inventory_comparison`, `effective_alias`, `coverage`, `sebrae_cruzamento` etc.) chamam estas funções
em vez de repetir o teste. Só depende de `core.config` (que não importa `domains`), para não criar ciclo.
"""

import math
import re
import unicodedata
from typing import Any, Callable, FrozenSet, Iterable, List, Mapping, Optional, Tuple

from core.config import client_own_serials


def is_missing_cell_value(value: Any) -> bool:
    """Return whether an Excel scalar represents an empty or not-a-number cell."""
    if value is None:
        return True
    return isinstance(value, float) and math.isnan(value)


def normalize_reference_value(value: Any) -> str:
    """Normaliza valores de série, apelido e cidade para comparações consistentes."""
    if is_missing_cell_value(value):
        return ""
    decomposed = unicodedata.normalize("NFKD", str(value).strip().upper())
    without_accents = "".join(char for char in decomposed if not unicodedata.combining(char))
    return re.sub(r"[^A-Z0-9]", "", without_accents)


# Conjunto normalizado memorizado por valor bruto (tupla de `client_own_serials()`), nunca de forma permanente.
_series_sebrae_cache: Tuple[Tuple[str, ...], FrozenSet[str]] = ((), frozenset())


# Séries de notebooks da própria Sebrae, fora das comparações (AGENTS.md, "Invariantes críticos"). São dados reais do
# cliente: vêm de `config/cliente.json` (ou da variável de ambiente) a cada chamada; sem configuração, nenhuma fica fora.
def series_sebrae() -> FrozenSet[str]:
    """Séries normalizadas dos notebooks da própria Sebrae, lidas da configuração local."""
    global _series_sebrae_cache
    brutas = tuple(client_own_serials())  # já muda sozinha com o arquivo (mtime/tamanho) e com a variável de ambiente
    guardado = _series_sebrae_cache  # cópia local: outra thread pode trocar o global entre a checagem e o retorno
    if guardado[0] != brutas:
        guardado = (brutas, frozenset(filter(None, (normalize_reference_value(serie) for serie in brutas))))
        _series_sebrae_cache = guardado
    return guardado[1]


def predicado_serie_sebrae() -> Callable[[Any], bool]:
    """Resolve o conjunto uma vez e devolve `serie -> bool` (mesma regra de `e_serie_sebrae`), para laços longos."""
    proprias = series_sebrae()
    return lambda serie: normalize_reference_value(serie) in proprias


def predicado_serie_do_sebrae(cadastro: Optional[Mapping[str, bool]] = None) -> Callable[[Any], bool]:
    """Mesma regra de `serie_do_sebrae`, com a lista do config resolvida uma vez (um `stat` por laço, não por linha)."""
    propria = predicado_serie_sebrae()
    return lambda serie: (cadastro is not None and bool(cadastro) and serie_fora_pela_regra(serie, cadastro)) or propria(serie)


# Sufixo após `PRNOTE` dos hostnames instalados em Curitiba, sem divergência de localidade.
PREFIXOS_HOSTNAME_CURITIBA = ("SJP", "RL", "ARC")


def e_serie_sebrae(serie: Any) -> bool:
    """A série (qualquer caixa, hífen ou espaço) é de um notebook da própria Sebrae."""
    return normalize_reference_value(serie) in series_sebrae()


def hostname_de_curitiba(hostname: Any) -> bool:
    """`PRNOTESJP`/`PRNOTERL`/`PRNOTEARC` com hífen, espaço ou marcador `(M)` no fim."""
    normalizado = normalize_reference_value(hostname)
    return normalizado.startswith("PRNOTE") and normalizado[len("PRNOTE"):].startswith(PREFIXOS_HOSTNAME_CURITIBA)


# Servidores (treinamento e `PRSRV*`): fora de Simpress e Sebrae, ignorados em todo o sistema (fonte única, AGENTS.md).
PREFIXOS_HOSTNAME_SERVIDOR = ("PRNOTETREIN", "PRSRV")


def hostname_de_servidor(hostname: Any) -> bool:
    """`PRNOTETREIN*` ou `PRSRV*` em qualquer caixa, com hífen ou espaço ignorados."""
    return normalize_reference_value(hostname).startswith(PREFIXOS_HOSTNAME_SERVIDOR)


def hostname_so_de_servidor(valor: Any) -> bool:
    """Campo com um ou vários hostnames (`A / B`, `A, B`): só é de servidor se todas as partes forem."""
    partes = [parte for parte in re.split(r"[/,]", str(valor or "")) if parte.strip()]
    return bool(partes) and all(hostname_de_servidor(parte) for parte in partes)


def _linha_de_servidor(item: Any) -> bool:
    """Hostname (`computador`/`hostname`) decide sozinho; sem ele, decide só `apelido`."""
    if not isinstance(item, dict):
        return False
    for chave in ("computador", "hostname"):
        if str(item.get(chave) or "").strip():
            return hostname_so_de_servidor(item.get(chave))
    return hostname_so_de_servidor(item.get("apelido"))


def _linha_de_sebrae(item: Any, cadastro: Optional[Mapping[str, bool]], so_endpoint: bool = False) -> bool:
    """Linha com série(s) (`A / B`): só sai se todas as partes saem pela regra; sem série, fica."""
    if not cadastro or not isinstance(item, dict):
        return False
    partes = [parte for parte in str(item.get("serie") or "").split("/") if parte.strip()]
    return bool(partes) and all(serie_fora_pela_regra(parte, cadastro, so_endpoint) for parte in partes)


def sem_servidor(items: Any, cadastro: Optional[Mapping[str, bool]] = None, so_endpoint: bool = False) -> List[Any]:
    """Tira da visão as linhas de servidor e, com `cadastro`, de notebook/Mac do Sebrae; o evento salvo não é regravado.

    `so_endpoint=True`: a lista vem do Endpoint, então série fora do cadastro (fora do padrão Simpress) também sai.
    """
    return [
        item for item in (items if isinstance(items, list) else [])
        if not _linha_de_servidor(item) and not _linha_de_sebrae(item, cadastro, so_endpoint)
    ]


def hostname_backup_com_cidade(hostname: Any, siglas: Iterable[str]) -> bool:
    """`PRNOTEBK` ou `PRNOTEBKP` + sigla de cidade conhecida + número opcional (hífen e espaço ignorados).

    `PRNOTEBKPAB01` tem duas leituras (BKP+AB, BK+PAB); basta uma ser sigla conhecida.
    """
    normalizado = normalize_reference_value(hostname)
    if not normalizado.startswith("PRNOTEBK"):
        return False
    conhecidas = {normalize_reference_value(sigla) for sigla in siglas}
    restos = (normalizado[len(forma):].rstrip("0123456789") for forma in ("PRNOTEBKP", "PRNOTEBK"))
    return any(resto and resto in conhecidas for resto in restos)


def hostname_e_macbook(hostname: Any) -> bool:
    """Lado do Endpoint: hostname de MacBook começa com `PRMAC`."""
    return normalize_reference_value(hostname).startswith("PRMAC")


def cadastro_e_macbook(*textos: Any) -> bool:
    """Lado do cadastro: `MACBOOK` nos campos passados (categoria, tipo e/ou modelo), sem acento e em maiúsculas."""
    juntos = unicodedata.normalize("NFKD", " ".join(str(texto or "") for texto in textos))
    return "MACBOOK" in "".join(c for c in juntos if not unicodedata.combining(c)).upper()


def _texto_normalizado(value: Any) -> str:
    """Maiúscula, sem acento, espaços colapsados (mantém pontuação)."""
    if is_missing_cell_value(value):
        return ""
    decomposed = unicodedata.normalize("NFKD", str(value).upper())
    sem_acento = "".join(char for char in decomposed if not unicodedata.combining(char))
    return " ".join(sem_acento.split())


def cidade_do_apelido_backup(apelido: Any, cidades: Iterable[str]) -> Optional[str]:
    """Cidade de um apelido `Backup <Cidade> [número]` (já sem o marcador "(M)"), senão None."""
    texto = _texto_normalizado(apelido)
    if not texto.startswith("BACKUP "):
        return None
    resto = re.sub(r"[\s\d]+$", "", texto[len("BACKUP "):])
    return {_texto_normalizado(cidade): cidade for cidade in cidades}.get(resto)


def usuario_e_administrador(texto: Any) -> bool:
    """Verdadeiro se alguma parte do texto de usuários do Endpoint for exatamente Administrador."""
    for parte in re.split(r",|;| / ", _texto_normalizado(texto)):
        parte = parte.split("HORARIO DA ULTIMA")[0].split("(")[0].strip(" .:-")
        if parte.rsplit("\\", 1)[-1].split("@")[0].strip() in {"ADMINISTRADOR", "ADMINISTRATOR"}:
            return True
    return False


# Notebook/Mac da Simpress (pedido do usuário, 05/12/2026): modelo do cadastro com um destes trechos OU série com um
# destes prefixos. Todo outro notebook/Mac é do Sebrae e sai do sistema; monitores e fones não entram na regra.
MODELOS_SIMPRESS = ("G11", "ZBOOK", "MACBOOK PRO 14")
PREFIXOS_SERIE_SIMPRESS = ("BRJ5512", "BRJ5492")


_MODELO_SIMPRESS_RE = re.compile(r"\b(?:" + "|".join(re.escape(t) for t in (*MODELOS_SIMPRESS, "ZB")) + r")\b")


def e_modelo_simpress(modelo: Any) -> bool:
    """Modelo do cadastro (sem aspas, caixa e espaços normalizados) com G11, ZBOOK, `ZB` isolado ou MACBOOK PRO 14."""
    texto = _texto_normalizado(re.sub("[\"'\u201c\u201d\u2033]", "", str(modelo or "")))
    return bool(_MODELO_SIMPRESS_RE.search(texto))


def e_serie_padrao_simpress(serie: Any) -> bool:
    """Série (qualquer caixa, hífen ou espaço) com prefixo de lote Simpress."""
    return normalize_reference_value(serie).startswith(PREFIXOS_SERIE_SIMPRESS)


def notebook_e_sebrae(serie: Any, modelo: Any) -> bool:
    """Só para item do cadastro já classificado como notebook ou MacBook."""
    return not (e_modelo_simpress(modelo) or e_serie_padrao_simpress(serie))


def situacao_sebrae_do_cadastro(equipment_cache: Mapping[str, Mapping[str, Any]], categorizar: Callable[[Any, Any], str]) -> dict:
    """Série normalizada -> True quando é notebook/Mac do Sebrae; monitor, fone e o resto: False.

    `categorizar(tipo, modelo)` vem de `equipment_search.categorize_equipment` (este módulo não o importa).
    """
    situacao: dict = {}
    sem_s: dict = {}
    for serial_key, item in equipment_cache.items():
        serie = item.get("serial") or serial_key
        chave = normalize_reference_value(serie)
        if chave:
            categoria = categorizar(item.get("tipo"), item.get("modelo"))
            situacao[chave] = categoria in ("notebook", "macbook") and notebook_e_sebrae(serie, item.get("modelo"))
            if chave[0] == "S" and categoria == "macbook":
                sem_s.setdefault(chave[1:], []).append(chave)
    # MacBook: o Endpoint traz a série sem `S` e o cadastro com `S`; vale só se o alias levar a uma série única.
    for alias, chaves in sem_s.items():
        if len(chaves) == 1 and alias not in situacao:
            situacao[alias] = situacao[chaves[0]]
    return situacao


def serie_fora_pela_regra(serie: Any, cadastro: Mapping[str, bool], so_endpoint: bool = False) -> bool:
    """`cadastro`: série normalizada -> True se notebook/Mac do Sebrae. Vazio desliga a regra.

    Série fora do mapa só sai com `so_endpoint=True` (linha que vem só do Endpoint, onde só há notebook/Mac);
    em lista de origem cadastro (monitor, fone, cadastro mais novo) ela fica.
    """
    chave = normalize_reference_value(serie)
    if not chave or not cadastro:
        return False
    if chave in cadastro:  # o alias sem `S` do MacBook já está no mapa (`situacao_sebrae_do_cadastro`, aqui mesmo)
        return cadastro[chave]
    return so_endpoint and not chave.startswith(PREFIXOS_SERIE_SIMPRESS)


def serie_do_sebrae(serie: Any, cadastro: Optional[Mapping[str, bool]] = None, so_endpoint: bool = False) -> bool:
    """Predicado único das telas: regra do mapa do cadastro OU lista `series_sebrae_fora` de `config/cliente.json`."""
    return (cadastro is not None and bool(cadastro) and serie_fora_pela_regra(serie, cadastro, so_endpoint)) or e_serie_sebrae(serie)
