from dataclasses import dataclass

from app.services.ai import AiService
from app.services.auth import AuthService
from app.services.charts import ChartService
from app.services.finnhub import FinnhubService
from app.services.options import OptionsService


@dataclass(frozen=True)
class Services:
    auth: AuthService
    finnhub: FinnhubService
    charts: ChartService
    options: OptionsService
    ai: AiService
