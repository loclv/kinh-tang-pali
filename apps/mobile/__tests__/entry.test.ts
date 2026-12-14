jest.mock('expo', () => ({ registerRootComponent: jest.fn() }));
jest.mock('../App', () => ({ __esModule: true, default: () => null }));

import { registerRootComponent } from 'expo';
import App from '../App';

test('Expo entry point registers the production app root', () => {
  require('../index');
  expect(registerRootComponent).toHaveBeenCalledWith(App);
});
