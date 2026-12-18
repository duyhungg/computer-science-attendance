"""Pure attendance aggregation for one class session.

This is the single source of truth for turning per-round sightings into the
final status of each student. It has no I/O so it can be tested exhaustively.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum


class AttendanceStatus(StrEnum):
    PRESENT = "present"
    LATE = "late"
    ABSENT = "absent"
    EXCUSED = "excused"
    LEFT_EARLY = "left_early"


@dataclass(frozen=True)
class RoundInfo:
    id: int
    round_no: int
    taken_at: datetime


@dataclass(frozen=True)
class Sighting:
    """A student was confirmed as seen in a round (by AI or manually)."""

    round_id: int
    student_id: int


@dataclass(frozen=True)
class StudentResult:
    status: AttendanceStatus
    first_seen_round_id: int | None
    check_in_at: datetime | None
    overridden: bool = False


def compute_session_attendance(
    student_ids: Iterable[int],
    rounds: Iterable[RoundInfo],
    sightings: Iterable[Sighting],
    session_started_at: datetime,
    late_after_minutes: int,
    overrides: Mapping[int, AttendanceStatus] | None = None,
    detect_left_early: bool = False,
) -> dict[int, StudentResult]:
    """Aggregate the confirmed rounds of a session.

    Rules (see CLAUDE.md section 4):
    - first seen in round 1, or in any round taken within `late_after_minutes`
      of the session start -> present
    - first seen later -> late, check_in_at = that round's time
    - never seen -> absent
    - optional: seen earlier but not in the last round -> left_early
    - a lecturer override always wins
    """
    ordered = sorted(rounds, key=lambda r: r.round_no)
    by_id = {r.id: r for r in ordered}
    grace_end = session_started_at + timedelta(minutes=late_after_minutes)
    seen: dict[int, set[int]] = {}
    for s in sightings:
        if s.round_id in by_id:
            seen.setdefault(s.student_id, set()).add(s.round_id)

    last_round = ordered[-1] if ordered else None
    overrides = overrides or {}
    out: dict[int, StudentResult] = {}
    for sid in student_ids:
        rounds_seen = sorted((by_id[rid] for rid in seen.get(sid, ())), key=lambda r: r.round_no)
        first = rounds_seen[0] if rounds_seen else None

        if first is None:
            status = AttendanceStatus.ABSENT
        elif first.round_no == 1 or first.taken_at <= grace_end:
            status = AttendanceStatus.PRESENT
        else:
            status = AttendanceStatus.LATE

        if (
            detect_left_early
            and first is not None
            and last_round is not None
            and last_round.round_no > first.round_no
            and last_round.id not in seen.get(sid, set())
        ):
            status = AttendanceStatus.LEFT_EARLY

        if sid in overrides:
            out[sid] = StudentResult(
                overrides[sid],
                first.id if first else None,
                first.taken_at if first else None,
                overridden=True,
            )
        else:
            out[sid] = StudentResult(
                status, first.id if first else None, first.taken_at if first else None
            )
    return out
