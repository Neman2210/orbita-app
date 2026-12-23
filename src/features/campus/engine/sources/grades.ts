import { z } from '@/data';
import { idField, optionalText, softFlag, softNumber, softText, titleField, numberField } from '../fields';
import { findList, readList, Report, type Parsed } from '../find';
import type { FlightPage } from '../flight';

export type GradeComponent = {
  code: string | null;
  name: string;
  kind: string | null;
  isExam: boolean;
  weight: number | null;
  /** `null`: оценок ещё нет. Это не 0%. */
  score: number | null;
};

export type CourseGrade = {
  courseId: string;
  code: string | null;
  title: string;
  status: string | null;
  /** Есть хотя бы одна оценка. Если нет, все итоги ниже `null`. */
  hasGrades: boolean;
  total: number | null;
  letter: string | null;
  gpa: number | null;
  admissionRating: number | null;
  admissionThreshold: number | null;
  /** Допуск к экзамену. `null`: ещё неизвестно. */
  admitted: boolean | null;
  components: GradeComponent[];
};

const componentSchema = z
  .object({
    code: softText,
    name: titleField,
    kind: softText,
    isExam: softFlag,
    weightPct: softNumber,
    scorePct: numberField,
    hasGradedElements: z.boolean().nullish(),
  })
  .transform(
    ({ weightPct, scorePct, hasGradedElements, ...rest }): GradeComponent => ({
      ...rest,
      weight: weightPct,
      score: hasGradedElements === false ? null : scorePct,
    }),
  );

const courseGradeSchema = z.object({
  courseId: idField,
  courseCode: softText,
  courseTitle: titleField,
  componentScores: z.array(z.unknown()),
  totalPct: numberField,
  letterGrade: optionalText,
  gpaValue: softNumber,
  admissionRatingPct: softNumber,
  admissionThresholdPct: softNumber,
  admitted: z.boolean().nullable().catch(null),
  status: softText,
});

export const gradeKeys = ['courseGrades'] as const;

export function parseGrades(page: FlightPage): Parsed<CourseGrade[]> {
  const report = new Report(page);
  const found = findList(
    page,
    {
      name: 'courseGrades',
      schema: courseGradeSchema,
      fields: ['courseId', 'courseTitle', 'componentScores', 'totalPct', 'letterGrade', 'admitted'],
      critical: ['totalPct'],
    },
    report,
  );
  if (!found) return report.changed('courseGrades');

  const rawComponents = found.items.flatMap(({ componentScores }) => componentScores);
  const known = rawComponents.some((item) => typeof item === 'object' && item !== null && 'hasGradedElements' in item);
  if (rawComponents.length > 0 && !known) report.missingField('componentScores[].hasGradedElements');

  const grades = found.items.map((course): CourseGrade => {
    const components = readList(course.componentScores, componentSchema, 'componentScores', report);
    // Пока оценок нет, сайт считает итог нулём, а допуск проваленным. Ненулевой итог важнее.
    const hasGrades = components.some(({ score }) => score !== null) || Boolean(course.totalPct);
    const known = <T>(value: T): T | null => (hasGrades ? value : null);
    return {
      courseId: course.courseId,
      code: course.courseCode,
      title: course.courseTitle,
      status: course.status,
      hasGrades,
      total: known(course.totalPct),
      letter: known(course.letterGrade),
      gpa: known(course.gpaValue),
      admissionRating: known(course.admissionRatingPct),
      admissionThreshold: course.admissionThresholdPct,
      admitted: known(course.admitted),
      components,
    };
  });
  return report.done(grades, grades.length);
}
