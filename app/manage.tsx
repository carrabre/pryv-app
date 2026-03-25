import { Redirect } from 'expo-router';

export default function ManageScreen() {
  return <Redirect href={{ pathname: '/chat', params: { panel: 'account' } }} />;
}
