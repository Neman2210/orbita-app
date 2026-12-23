import { Medal, UserCheck } from 'lucide-react';
import { ProgressBar, ProgressRing } from '@/design';
import styles from './campus.module.css';
import type { CourseAttendance, CourseGrade } from './engine';
import { PartCard } from './PartCard';
import { plural } from './text';

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const percent = (value: number) => `${number.format(value)}%`;

export const GradesTab = () => (
  <div className={styles.grades}>
    <PartCard
      part="grades"
      icon={Medal}
      caption="Оценки"
      isEmpty={(courses) => courses.length === 0}
      emptyTitle="Оценок пока нет"
      emptyText="Они появятся после первых проверенных работ."
    >
      {(courses) => (
        <ul className={styles.courses}>
          {courses.map((course) => (
            <Course key={course.courseId} course={course} />
          ))}
        </ul>
      )}
    </PartCard>
    <PartCard
      part="attendance"
      icon={UserCheck}
      caption="Посещаемость"
      isEmpty={(courses) => courses.length === 0}
      emptyTitle="Посещаемости пока нет"
      emptyText="Она появится, когда преподаватели начнут отмечать занятия."
    >
      {(courses) => (
        <ul className={styles.rows}>
          {courses.map((course) => (
            <Attendance key={course.courseId ?? course.title} course={course} />
          ))}
        </ul>
      )}
    </PartCard>
  </div>
);

function Course({ course }: { course: CourseGrade }) {
  const { title, code, hasGrades, total, letter, gpa, admitted, admissionRating, admissionThreshold, components } = course;
  const facts = [letter && `Оценка ${letter}`, gpa !== null && `GPA ${number.format(gpa)}`].filter(Boolean).join(', ');
  return (
    <li className={styles.course}>
      <div className={styles.courseHead}>
        <span className={styles.taskText}>
          <strong>{title}</strong>
          {code && <span>{code}</span>}
          {facts && <span>{facts}</span>}
          {admitted !== null && (
            <span data-bad={!admitted || undefined}>
              {admitted ? 'Допуск к экзамену есть' : 'Допуска к экзамену нет'}
              {admissionRating !== null && admissionThreshold !== null && `: ${percent(admissionRating)} при пороге ${percent(admissionThreshold)}`}
            </span>
          )}
        </span>
        {total !== null && (
          <ProgressRing value={total / 100} label={`${title}: итог`} size={76} thickness={9}>
            <strong className={styles.total}>{percent(total)}</strong>
          </ProgressRing>
        )}
      </div>
      {hasGrades ? (
        <dl className={styles.components}>
          {components.map(({ code: key, name, weight, score }) => (
            <div key={`${key}${name}`}>
              <dt>
                {name}
                {weight !== null && <span> вес {percent(weight)}</span>}
              </dt>
              <dd>{score === null ? 'оценок нет' : percent(score)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className={styles.free}>Оценок ещё нет</p>
      )}
    </li>
  );
}

function Attendance({ course }: { course: CourseAttendance }) {
  const { title, rate, present, absent, late, threshold, missesLeft } = course;
  const isLow = rate !== null && threshold !== null && rate < threshold;
  return (
    <li className={styles.attendance}>
      <strong>{title}</strong>
      <strong data-bad={isLow || undefined}>{rate === null ? '–' : percent(rate)}</strong>
      {rate === null ? (
        <span>Занятия ещё не отмечали</span>
      ) : (
        <>
          <ProgressBar value={rate / 100} label={`${title}: посещаемость`} className={styles.bar} />
          <span>
            Посещено {present}, пропущено {absent}, опозданий {late}
          </span>
        </>
      )}
      {missesLeft !== null && (
        <span data-bad={missesLeft <= 1 || undefined}>
          {missesLeft > 0 ? `Можно пропустить ещё ${plural(missesLeft, 'занятие', 'занятия', 'занятий')}` : 'Пропускать больше нельзя'}
          {threshold !== null && `, порог ${percent(threshold)}`}
        </span>
      )}
    </li>
  );
}
