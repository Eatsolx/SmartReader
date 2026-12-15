import { mount } from 'svelte';
import App from './App.svelte';
import './style.css';
import './glass.css';
import { readGlass } from './lib/state/theme';
import { installGlass } from './lib/platform/glass';

document.documentElement.dataset.glass = readGlass();
mount(App, { target: document.getElementById('app')! });
installGlass();
