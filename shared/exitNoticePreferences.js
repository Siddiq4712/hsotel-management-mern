export const noticeCategories = {
  approval:'Approval tasks', decision:'Decisions', correction:'Corrections', checkout:'Checkout',
  checkin:'Check-in', overdue:'Overdue', academics:'Academics', mess:'Mess', general:'General notices',
};
export const noticeChannels=['inApp','email','push'];
export const noticeFrequencies=['immediate','daily','weekly','off'];
export const defaultNoticePreferences=Object.fromEntries(Object.keys(noticeCategories)
  .map(key=>[key,{inApp:'immediate',email:'off',push:'off'}]));
export function validateNoticePreferences(input) {
  if (!input || typeof input!=='object' || Object.keys(input).length!==Object.keys(noticeCategories).length) {
    throw new Error('Provide preferences for all categories.');
  }
  for(const key of Object.keys(noticeCategories)){
    if (Object.keys(input[key]||{}).length!==noticeChannels.length ||
        !noticeChannels.every(channel=>noticeFrequencies.includes(input[key]?.[channel]))) {
      throw new Error('Choose a valid frequency for each channel.');
    }
  }
  return input;
}
