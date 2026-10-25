import unicodedata


def cle_pays(nom: str | None) -> str:
    """Clé de comparaison d'un nom de pays : sans accents, sans casse, espaces normalisés."""
    texte = unicodedata.normalize("NFD", (nom or "").strip())
    texte = "".join(c for c in texte if unicodedata.category(c) != "Mn")
    return " ".join(texte.casefold().split())
