import { cornerRadius } from '../../theme/cornerRadius';
import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Spin, Avatar } from 'antd';
import { message } from '../common/workspaceFeedback';
import { UserOutlined, GoogleOutlined } from '@ant-design/icons';
import { normalizeRole } from '../../../../shared/roles.js';
import { ROLE_LABELS } from '../../../../shared/permissions.js';
import { signInRequestMessage } from '../../../../shared/signInMessages.js';
import { useAuth } from '../../context/AuthContext';
import { authAPI } from '../../services/api';

const OAuthCallback = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { completeLogin } = useAuth();
  const [userData, setUserData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);

  const exchange = useRef(null);
  useEffect(() => {
    let current = true;
    let redirectTimer;
    const failLogin = text => {
      setErrorMsg(text);
      setLoading(false);
      message.error({ key: 'google-sign-in-error', content: text });
      redirectTimer = setTimeout(() => navigate('/login', { replace: true }), 2000);
    };

    const code = new URLSearchParams(location.hash.slice(1)).get('code');
    if (!exchange.current) {
      const verifier = sessionStorage.getItem('googleLoginVerifier');
      sessionStorage.removeItem('googleLoginVerifier');
      if (code && verifier) exchange.current = authAPI.googleExchange({ code, verifier });
    }

    if (!exchange.current) {
      failLogin('Google sign-in could not be completed. Please try again.');
    } else {
      exchange.current.then(({ data }) => {
        if (!current) return;
        if (data.activationToken) {
          navigate('/login', { replace: true, state: { activationToken: data.activationToken } });
          return;
        }
        const role = normalizeRole(data.user?.role);
        if (!data.token || !Object.hasOwn(ROLE_LABELS, role)) {
          failLogin('Your account does not have valid permissions.');
          return;
        }
        const user = { ...data.user, role };
        setUserData(user);
        setLoading(false);
        completeLogin(data.token, user);
        message.success({ key: 'google-sign-in-welcome', content: 'Welcome back, ' + (user.first_name || user.username) + '!' });
        navigate('/dashboard', { replace: true });
      }).catch(error => {
        if (current) failLogin(signInRequestMessage(error, 'Unable to finish Google sign-in. Try again.'));
      });
    }
    return () => {
      current = false;
      clearTimeout(redirectTimer);
    };
  }, [location.hash, navigate, completeLogin]);

  return (
    <div style={{ 
      display: 'flex', 
      flexDirection: 'column',
      justifyContent: 'center', 
      alignItems: 'center', 
      height: '100vh',
      backgroundColor: '#f5f5f5' 
    }}>
      <div style={{
        background: 'white',
        padding: '30px',
        borderRadius: cornerRadius.surface,
        boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
        textAlign: 'center',
        maxWidth: '400px',
        width: '90%'
      }}>
        {loading ? (
          <>
            <div style={{ marginBottom: '20px' }}>
              {userData ? (
                <Avatar 
                  size={80} 
                  src={userData.profileImage} 
                  icon={<UserOutlined />}
                  style={{ border: '2px solid #1890ff' }}
                />
              ) : (
                <Avatar 
                  size={80} 
                  icon={<GoogleOutlined />}
                  style={{ backgroundColor: '#1890ff' }}
                />
              )}
            </div>
            <h2 style={{ marginBottom: '20px', fontWeight: 500 }}>
              {userData ? `Welcome, ${userData.first_name || userData.userName}!` : 'Verifying your account...'}
            </h2>
            <Spin size="large" />
            <p style={{ marginTop: '20px', color: '#666' }}>
              {errorMsg || 'Signing you in securely...'}
            </p>
          </>
        ) : (
          <>
            <div style={{ marginBottom: '20px' }}>
              {errorMsg ? (
                <Avatar 
                  size={80} 
                  icon={<UserOutlined />}
                  style={{ backgroundColor: '#ff4d4f' }}
                />
              ) : (
                <Avatar 
                  size={80} 
                  src={userData?.profileImage} 
                  icon={<UserOutlined />}
                  style={{ border: '2px solid #52c41a' }}
                />
              )}
            </div>
            <h2 style={{ marginBottom: '20px', fontWeight: 500 }}>
              {errorMsg ? 'Authentication Failed' : `Welcome, ${userData?.first_name || userData?.userName}!`}
            </h2>
            <p style={{ color: errorMsg ? '#ff4d4f' : '#52c41a' }}>
              {errorMsg || 'Authentication successful! Redirecting...'}
            </p>
          </>
        )}
      </div>
    </div>
  );
};

export default OAuthCallback;
