from typing import Annotated

from fastapi import Path

SYMBOL_PATTERN = r"^[A-Za-z.]{1,10}$"

Symbol = Annotated[str, Path(pattern=SYMBOL_PATTERN)]
