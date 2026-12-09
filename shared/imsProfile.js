export function imsProfileSections(ims, formatDate) {
  if (!ims) return [];
  const { academic, contact, tutor, attendance, personal } = ims;
  const sections = [
    ['Academics', [
      ['Course', academic?.course], ['Department', academic?.department], ['Admission year', academic?.admissionYear],
      ['Semester', academic?.semester], ['Section', academic?.section]
    ]],
    ['IMS contact', [
      ['IMS account email', contact?.imsEmail], ['Personal email', contact?.personalEmail],
      ['Student phone', contact?.phone], ['Parent phone', ims.parentPhone]
    ]],
    ['Tutor', [['Name', tutor?.name], ['College email', tutor?.email], ['Phone', tutor?.phone]]],
    ['Campus attendance', [
      ['Present this month', attendance?.present], ['Absent this month', attendance?.absent],
      ['Last recorded date', attendance && formatDate(attendance.lastAvailableDate)]
    ]],
    ['Personal details', [
      ['Blood group', personal?.bloodGroup], ['Present address', personal?.presentAddress],
      ['Permanent address', personal?.permanentAddress]
    ]]
  ];
  return sections.map(([title, fields]) => [title, fields.filter(([, value]) => value != null && String(value).trim())])
    .filter(([, fields]) => fields.length);
}
