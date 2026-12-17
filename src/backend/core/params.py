from typing import Annotated

from fastapi import Path

Symbol = Annotated[str, Path(pattern=r"^[A-Za-z.]{1,10}$")]
