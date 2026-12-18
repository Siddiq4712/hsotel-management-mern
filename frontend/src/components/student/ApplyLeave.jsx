import { Navigate } from 'react-router-dom';

export default function ApplyLeave() {
  return <Navigate replace to='/exit-requests?apply=1' />;
}
