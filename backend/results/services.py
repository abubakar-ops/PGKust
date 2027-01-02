from collections import defaultdict

from django.db.models import Q

from courses.models import CourseAllocation, Enrollment
from .models import Result


def _build_batch_progress(
    allocations,
    enrollments_by_allocation,
    submitted_enrollment_ids,
    submitted_results_by_allocation,
):
    courses = []
    for allocation in allocations:
        expected_enrollments = enrollments_by_allocation[allocation.id]
        missing_enrollments = [
            enrollment for enrollment in expected_enrollments
            if enrollment.id not in submitted_enrollment_ids
        ]
        expected_count = len(expected_enrollments)
        result_count = expected_count - len(missing_enrollments)
        if not expected_count:
            progress_status = "NO_ENROLLMENTS"
        elif result_count == 0:
            progress_status = "NOT_UPLOADED"
        elif result_count < expected_count:
            progress_status = "INCOMPLETE"
        else:
            progress_status = "COMPLETE"

        courses.append({
            "allocation": allocation.id,
            "course_code": allocation.course.code,
            "course_title": allocation.course.title,
            "programme_name": allocation.course.programme.name,
            "lecturer": allocation.lecturer.user.get_full_name(),
            "lecturer_email": allocation.lecturer.user.email,
            "status": progress_status,
            "submitted": progress_status in ("COMPLETE", "NO_ENROLLMENTS"),
            "expected_result_count": expected_count,
            "result_count": result_count,
            "missing_students": [
                {
                    "matric_number": enrollment.student.matric_number,
                    "student_name": enrollment.student.user.get_full_name(),
                }
                for enrollment in missing_enrollments
            ],
            "submitted_results": submitted_results_by_allocation[allocation.id],
        })

    return {
        "expected_course_count": len(courses),
        "submitted_course_count": sum(course["status"] == "COMPLETE" for course in courses),
        "missing_course_count": sum(
            course["status"] in ("NOT_UPLOADED", "INCOMPLETE") for course in courses
        ),
        "no_enrollment_course_count": sum(
            course["status"] == "NO_ENROLLMENTS" for course in courses
        ),
        "courses": courses,
    }


def get_batch_progress(batch):
    """Summarize required result submissions for each allocation in a batch."""
    allocations = list(
        CourseAllocation.objects.filter(
            session=batch.session,
            semester=batch.semester,
            course__programme__programme_type=batch.programme_type,
        ).select_related("course", "course__programme", "lecturer__user")
    )
    allocation_ids = [allocation.id for allocation in allocations]
    enrollments_by_allocation = defaultdict(list)
    for enrollment in Enrollment.objects.filter(
        allocation_id__in=allocation_ids,
        status=Enrollment.Status.APPROVED,
    ).select_related("student__user").order_by("student__matric_number"):
        enrollments_by_allocation[enrollment.allocation_id].append(enrollment)

    submitted_enrollment_ids = set(
        Result.objects.filter(
            batch=batch,
            enrollment__allocation_id__in=allocation_ids,
            enrollment__status=Enrollment.Status.APPROVED,
        ).values_list("enrollment_id", flat=True)
    )
    submitted_results_by_allocation = defaultdict(list)
    for result in Result.objects.filter(
        batch=batch,
        enrollment__allocation_id__in=allocation_ids,
        enrollment__status=Enrollment.Status.APPROVED,
    ).select_related("enrollment__student__user").order_by(
        "enrollment__student__matric_number"
    ):
        submitted_results_by_allocation[result.enrollment.allocation_id].append({
            "matric_number": result.enrollment.student.matric_number,
            "student_name": result.enrollment.student.user.get_full_name(),
            "score": result.score,
            "grade": result.grade,
            "grade_point": result.grade_point,
        })

    return _build_batch_progress(
        allocations,
        enrollments_by_allocation,
        submitted_enrollment_ids,
        submitted_results_by_allocation,
    )


def get_batches_progress(batches):
    """Summarize progress for multiple batches using a fixed set of queries."""
    batches = list(batches)
    if not batches:
        return {}

    batches_by_scope = defaultdict(list)
    for batch in batches:
        scope = (batch.session_id, batch.semester, batch.programme_type)
        batches_by_scope[scope].append(batch)

    allocation_scope = Q()
    for session_id, semester, programme_type in batches_by_scope:
        allocation_scope |= Q(
            session_id=session_id,
            semester=semester,
            course__programme__programme_type=programme_type,
        )

    allocations = list(
        CourseAllocation.objects.filter(allocation_scope).select_related(
            "course", "course__programme", "lecturer__user"
        )
    )
    allocations_by_scope = defaultdict(list)
    for allocation in allocations:
        scope = (
            allocation.session_id,
            allocation.semester,
            allocation.course.programme.programme_type,
        )
        allocations_by_scope[scope].append(allocation)

    allocation_ids = [allocation.id for allocation in allocations]
    enrollments_by_allocation = defaultdict(list)
    for enrollment in Enrollment.objects.filter(
        allocation_id__in=allocation_ids,
        status=Enrollment.Status.APPROVED,
    ).select_related("student__user").order_by(
        "allocation_id", "student__matric_number"
    ):
        enrollments_by_allocation[enrollment.allocation_id].append(enrollment)

    batches_by_scope_ids = {
        scope: [batch.id for batch in scoped_batches]
        for scope, scoped_batches in batches_by_scope.items()
    }
    results_scope = Q()
    for scope, batch_ids in batches_by_scope_ids.items():
        scope_allocation_ids = [
            allocation.id for allocation in allocations_by_scope[scope]
        ]
        if scope_allocation_ids:
            results_scope |= Q(
                batch_id__in=batch_ids,
                enrollment__allocation_id__in=scope_allocation_ids,
                enrollment__status=Enrollment.Status.APPROVED,
            )

    submitted_enrollment_ids_by_batch = defaultdict(set)
    submitted_results_by_batch = defaultdict(lambda: defaultdict(list))
    if results_scope:
        for result in Result.objects.filter(results_scope).select_related(
            "enrollment__student__user"
        ).order_by(
            "batch_id",
            "enrollment__allocation_id",
            "enrollment__student__matric_number",
        ):
            enrollment = result.enrollment
            submitted_enrollment_ids_by_batch[result.batch_id].add(enrollment.id)
            submitted_results_by_batch[result.batch_id][
                enrollment.allocation_id
            ].append({
                "matric_number": enrollment.student.matric_number,
                "student_name": enrollment.student.user.get_full_name(),
                "score": result.score,
                "grade": result.grade,
                "grade_point": result.grade_point,
            })

    return {
        batch.id: _build_batch_progress(
            allocations_by_scope[
                (batch.session_id, batch.semester, batch.programme_type)
            ],
            enrollments_by_allocation,
            submitted_enrollment_ids_by_batch[batch.id],
            submitted_results_by_batch[batch.id],
        )
        for batch in batches
    }
