// Seed the editor with the campus used by the attendance app. Publishing is opt-in.
export const campusDefaults = {
  enabled: false, latitude: 9.1474619, longitude: 77.8276993, radius: 200, accuracy: 30,
  first: 30, second: 15, deadline: true, interval: 30,
};

export function validCampus(c) {
  const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  return !!c && Object.keys(c).every(k => Object.hasOwn(campusDefaults,k)) &&
    typeof c.enabled === 'boolean' && typeof c.deadline === 'boolean' &&
    Number.isFinite(c.latitude) && Math.abs(c.latitude)<=90 &&
    Number.isFinite(c.longitude) && Math.abs(c.longitude)<=180 &&
    integer(c.radius,50,5000) && integer(c.accuracy,1,100) && c.accuracy<c.radius &&
    integer(c.first,1,1440) && integer(c.second,1,c.first-1) && integer(c.interval,15,240);
}

export function campusLabel(info, now=Date.now()) {
  if (!info) return '';
  const expired = info.state==='expired' || (info.state==='inside' && now>=info.expiresAt);
  const label = expired ? 'GPS verification expired' : {
    inside:'Inside campus · GPS verified', outside:'Outside campus · GPS detected',
    gate:'Campus return recorded at gate', departed:'Campus exit recorded at gate',
    boundary:'Possible campus exit · GPS confirmation pending',off:'Location off', unknown:'Campus presence unverified',
  }[info.state];
  const time = info.at ? new Date(info.at).toLocaleString('en-IN',{
    timeZone:'Asia/Kolkata', day:'numeric', month:'short',hour:'numeric',minute:'2-digit'
  }) : '';
  return [label, time && (expired?'Last verified ':'')+time, 'Hostel check-in pending'].filter(Boolean).join(' · ');
}
