"""Per-class authorisation. Every lecturer endpoint goes through these helpers."""

from sqlalchemy.orm import Session

from app.core.errors import forbidden, not_found
from app.models import AttendanceRound, Class, ClassSession, Role, User


def class_for(db: Session, user: User, class_id: int) -> Class:
    cls = db.get(Class, class_id)
    if cls is None:
        raise not_found("Không tìm thấy lớp")
    if user.role != Role.ADMIN and cls.lecturer_id != user.id:
        raise forbidden()
    return cls


def session_for(db: Session, user: User, session_id: int) -> tuple[ClassSession, Class]:
    sess = db.get(ClassSession, session_id)
    if sess is None:
        raise not_found("Không tìm thấy buổi học")
    return sess, class_for(db, user, sess.class_id)


def round_for(
    db: Session, user: User, round_id: int
) -> tuple[AttendanceRound, ClassSession, Class]:
    rnd = db.get(AttendanceRound, round_id)
    if rnd is None:
        raise not_found("Không tìm thấy lượt điểm danh")
    sess, cls = session_for(db, user, rnd.session_id)
    return rnd, sess, cls
