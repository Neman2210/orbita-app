import type { Parsed } from './find';
import { openFlightPage } from './flight';
import { assignmentKeys, parseAssignments, type AssignmentsData } from './sources/assignments';
import { attendanceKeys, parseAttendance, parseAttendedLessons, type AttendedLesson, type CourseAttendance } from './sources/attendance';
import { gradeKeys, parseGrades, type CourseGrade } from './sources/grades';
import { homeKeys, parseAnnouncements, parseObservations, type AnnouncementsData, type Observation } from './sources/home';
import { parseNotifications, type NotificationsData } from './sources/notifications';
import { parseSchedule, scheduleKeys, type ScheduleData } from './sources/schedule';

/** Данные кампуса по частям. Имя части годится как ключ `campusCache`: значения это обычный JSON. */
export type CampusParts = {
  notifications: NotificationsData;
  assignments: AssignmentsData;
  announcements: AnnouncementsData;
  observations: Observation[];
  schedule: ScheduleData;
  grades: CourseGrade[];
  attendance: CourseAttendance[];
  attendedLessons: AttendedLesson[];
};

export type CampusPart = keyof CampusParts;
/** Части одного ответа независимы: сломанные наблюдения не мешают объявлениям. */
export type ParsedParts = { [K in CampusPart]?: Parsed<CampusParts[K]> };

/** Откуда берутся данные. Других адресов раздел не запрашивает, изменяющих запросов нет. */
export const campusSources = {
  notifications: {
    path: '/api/notifications?lang=ru&limit=50',
    parse: (body: string): ParsedParts => ({ notifications: parseNotifications(body) }),
  },
  assignments: {
    path: '/ru/assignments',
    parse: (body: string): ParsedParts => ({ assignments: parseAssignments(openFlightPage(body, assignmentKeys)) }),
  },
  home: {
    path: '/ru',
    parse: (body: string): ParsedParts => {
      const page = openFlightPage(body, homeKeys);
      return { announcements: parseAnnouncements(page), observations: parseObservations(page) };
    },
  },
  schedule: {
    path: '/ru/schedule',
    parse: (body: string): ParsedParts => ({ schedule: parseSchedule(openFlightPage(body, scheduleKeys)) }),
  },
  grades: {
    path: '/ru/grades',
    parse: (body: string): ParsedParts => ({ grades: parseGrades(openFlightPage(body, gradeKeys)) }),
  },
  attendance: {
    path: '/ru/attendance',
    parse: (body: string): ParsedParts => {
      const page = openFlightPage(body, attendanceKeys);
      return { attendance: parseAttendance(page), attendedLessons: parseAttendedLessons(page) };
    },
  },
} as const;

export type CampusSource = keyof typeof campusSources;
