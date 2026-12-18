from datetime import datetime, timedelta

from app.domain.attendance import (
    AttendanceStatus as S,
)
from app.domain.attendance import (
    RoundInfo,
    Sighting,
    compute_session_attendance,
)

T0 = datetime(2026, 9, 7, 7, 0)
R1 = RoundInfo(1, 1, T0 + timedelta(minutes=2))
R2 = RoundInfo(2, 2, T0 + timedelta(minutes=30))
R3 = RoundInfo(3, 3, T0 + timedelta(minutes=90))


def run(sightings, rounds=(R1, R2, R3), late_after=10, overrides=None, left_early=False):
    return compute_session_attendance(
        [1, 2, 3, 4],
        rounds,
        [Sighting(r, s) for r, s in sightings],
        T0,
        late_after,
        overrides,
        left_early,
    )


def test_seen_in_first_round_is_present() -> None:
    res = run([(1, 1)])
    assert res[1].status is S.PRESENT
    assert res[1].first_seen_round_id == 1
    assert res[1].check_in_at == R1.taken_at


def test_first_seen_in_later_round_is_late() -> None:
    res = run([(2, 2), (3, 2)])
    assert res[2].status is S.LATE
    assert res[2].check_in_at == R2.taken_at


def test_never_seen_is_absent() -> None:
    res = run([(1, 1)])
    assert res[3].status is S.ABSENT
    assert res[3].first_seen_round_id is None


def test_round_within_grace_period_counts_as_present() -> None:
    early_r2 = RoundInfo(2, 2, T0 + timedelta(minutes=8))
    res = run([(2, 1)], rounds=(R1, early_r2))
    assert res[1].status is S.PRESENT


def test_override_wins() -> None:
    res = run([(1, 1)], overrides={1: S.ABSENT, 3: S.EXCUSED})
    assert res[1].status is S.ABSENT and res[1].overridden
    assert res[3].status is S.EXCUSED


def test_left_early_only_when_enabled() -> None:
    sightings = [(1, 1), (2, 1)]  # seen in R1, R2 but not R3
    assert run(sightings)[1].status is S.PRESENT
    assert run(sightings, left_early=True)[1].status is S.LEFT_EARLY


def test_seen_in_last_round_is_not_left_early() -> None:
    res = run([(1, 1), (3, 1)], left_early=True)
    assert res[1].status is S.PRESENT


def test_single_round_never_left_early() -> None:
    res = run([(1, 1)], rounds=(R1,), left_early=True)
    assert res[1].status is S.PRESENT


def test_sighting_for_unknown_round_ignored() -> None:
    res = run([(99, 1)])
    assert res[1].status is S.ABSENT


def test_no_rounds_everyone_absent() -> None:
    res = run([], rounds=())
    assert all(r.status is S.ABSENT for r in res.values())
