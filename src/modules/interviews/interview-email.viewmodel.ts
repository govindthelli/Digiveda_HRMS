export type InterviewEmailEvent =
  | 'interview-scheduled'
  | 'interview-rescheduled'
  | 'interview-cancelled'
  | 'interview-reminder';

export type InterviewEmailViewModel = {
  event: InterviewEmailEvent;
  candidateName: string;
  jobTitle: string;
  interviewRound: string;
  interviewDate: string;
  startTime: string;
  endTime: string;
  timeZone: string;
  durationMinutes: number;
  interviewMode: string;
  interviewerName: string;
  interviewerDesignation: string;
  panelMembers: string[];
  meetingLink: string;
  calendarEventUrl: string;
  location: string;
  instructions: string;
  companyName: string;
  recruiterName: string;
  recruiterEmail: string;
  recruiterPhone: string;
  replyTo: string;
  selfScheduleUrl: string;
  rescheduleRequestUrl: string;
  rescheduleInstructions: string;
};

const EVENT_COPY: Record<InterviewEmailEvent, { heading: string; candidateIntro: string; internalIntro: string }> = {
  'interview-scheduled': {
    heading: 'Interview confirmed',
    candidateIntro: 'Your interview has been scheduled. Please review the confirmed details below.',
    internalIntro: 'An interview has been scheduled. The confirmed details are below.',
  },
  'interview-rescheduled': {
    heading: 'Interview rescheduled',
    candidateIntro: 'Your interview schedule has been updated. Please use the revised details below.',
    internalIntro: 'An interview schedule has been updated. Please use the revised details below.',
  },
  'interview-cancelled': {
    heading: 'Interview cancelled',
    candidateIntro: 'This interview has been cancelled. The previous appointment is no longer active.',
    internalIntro: 'This interview has been cancelled. The previous appointment is no longer active.',
  },
  'interview-reminder': {
    heading: 'Interview reminder',
    candidateIntro: 'This is a reminder for your upcoming interview. Please review the details below.',
    internalIntro: 'This is a reminder for an upcoming interview. Please review the details below.',
  },
};

export function interviewTemplateContext(
  model: InterviewEmailViewModel,
  audience: 'candidate' | 'internal'
): Record<string, unknown> {
  const copy = EVENT_COPY[model.event];
  return {
    ...model,
    emailHeading: copy.heading,
    emailIntro: audience === 'candidate' ? copy.candidateIntro : copy.internalIntro,
    panelMembersText: model.panelMembers.join(', '),
    isCancelled: model.event === 'interview-cancelled',
    hasOnlineMeeting: Boolean(model.meetingLink),
    hasCalendarEvent: Boolean(model.calendarEventUrl),
    hasLocation: Boolean(model.location),
    hasInstructions: Boolean(model.instructions),
    hasRecruiterContact: Boolean(model.recruiterEmail || model.recruiterPhone),
    hasSelfScheduleAction: Boolean(model.selfScheduleUrl),
    hasRescheduleAction: Boolean(model.rescheduleRequestUrl),
  };
}

export function interviewPlainText(
  model: InterviewEmailViewModel,
  audience: 'candidate' | 'internal'
) {
  const copy = EVENT_COPY[model.event];
  const lines = [
    copy.heading,
    '',
    audience === 'candidate' ? `Hello ${model.candidateName},` : 'Hello interview team,',
    copy[audience === 'candidate' ? 'candidateIntro' : 'internalIntro'],
    '',
    `Candidate: ${model.candidateName}`,
    `Position: ${model.jobTitle}`,
    `Interview round: ${model.interviewRound}`,
    `Date: ${model.interviewDate}`,
    `Time: ${model.startTime}–${model.endTime}`,
    `Time zone: ${model.timeZone}`,
    `Duration: ${model.durationMinutes} minutes`,
    `Mode: ${model.interviewMode}`,
    `Interviewer: ${model.interviewerName}${model.interviewerDesignation ? `, ${model.interviewerDesignation}` : ''}`,
    model.panelMembers.length > 0 ? `Panel: ${model.panelMembers.join(', ')}` : '',
    model.location ? `Location: ${model.location}` : '',
    model.meetingLink ? `Join Google Meet: ${model.meetingLink}` : '',
    model.calendarEventUrl ? `Calendar event: ${model.calendarEventUrl}` : '',
    model.instructions ? `Instructions: ${model.instructions}` : '',
    model.selfScheduleUrl ? `Choose an interview time: ${model.selfScheduleUrl}` : '',
    model.rescheduleRequestUrl
      ? `Request a different time: ${model.rescheduleRequestUrl}`
      : model.rescheduleInstructions,
    '',
    model.recruiterName ? `Recruitment contact: ${model.recruiterName}` : '',
    model.recruiterEmail ? `Email: ${model.recruiterEmail}` : '',
    model.recruiterPhone ? `Phone: ${model.recruiterPhone}` : '',
    model.companyName,
  ];
  return lines.filter((line, index) => line || lines[index - 1] !== '').join('\n').trim();
}
