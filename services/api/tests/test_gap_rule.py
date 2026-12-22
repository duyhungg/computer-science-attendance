"""The gap rule (ADR 0007) reaches the matching code through the settings."""

import pytest

from app.core.config import Settings, get_settings
from app.services import recognition


def test_settings_reach_the_thresholds(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "match_gap_score", 0.7)
    monkeypatch.setattr(get_settings(), "match_min_gap", 0.2)
    th = recognition.thresholds()
    assert (th.gap_score, th.min_gap) == (0.7, 0.2)


def test_on_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MATCH_MIN_GAP")
    monkeypatch.delenv("MATCH_GAP_SCORE", raising=False)
    s = Settings(_env_file=None)
    assert (s.match_gap_score, s.match_min_gap) == (0.45, 0.12)
