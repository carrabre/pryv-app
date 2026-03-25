import { Redirect } from 'expo-router';

export default function LoginScreen() {
  return <Redirect href={{ pathname: '/chat', params: { overlay: 'auth' } }} />;
}
