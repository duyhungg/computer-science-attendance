"""Create demo accounts and a class for local testing: `python -m app.seed_demo`.

Never run against production. All passwords are `demo12345`.
"""

from datetime import date, timedelta

from sqlalchemy import select

from app.core.db import get_sessionmaker
from app.core.security import hash_password
from app.models import Class, Enrollment, Role, Student, User

PASSWORD = "demo12345"


def main() -> None:
    db = get_sessionmaker()()
    if db.scalar(select(User).where(User.email == "admin@demo.edu")):
        print("Demo data already exists")
        return
    pw = hash_password(PASSWORD)
    db.add(User(email="admin@demo.edu", password_hash=pw, full_name="Quản trị", role=Role.ADMIN))
    lecturer = User(
        email="gv@demo.edu", password_hash=pw, full_name="Giảng viên Demo", role=Role.LECTURER
    )
    db.add(lecturer)
    db.flush()
    cls = Class(
        course_code="CS101",
        name="Nhập môn lập trình",
        semester="2026-2",
        semester_end=date.today() + timedelta(days=120),
        lecturer_id=lecturer.id,
        late_after_minutes=10,
    )
    db.add(cls)
    db.flush()
    for i in range(1, 6):
        u = User(
            email=f"sv{i}@demo.edu", password_hash=pw, full_name=f"Sinh viên {i}", role=Role.STUDENT
        )
        db.add(u)
        db.flush()
        st = Student(user_id=u.id, student_code=f"SV00{i}", full_name=u.full_name)
        db.add(st)
        db.flush()
        db.add(Enrollment(class_id=cls.id, student_id=st.id))
    db.commit()
    print(f"Demo data created. Password for every account: {PASSWORD}")


if __name__ == "__main__":
    main()
