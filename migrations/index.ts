import * as migration_20261201_203600_base from './20261201_203600_base';
import * as migration_20261201_203602_blocks from './20261201_203602_blocks';
import * as migration_20261201_204313_experiment_labels from './20261201_204313_experiment_labels';
import * as migration_20261202_053134_experiment_tools from './20261202_053134_experiment_tools';
import * as migration_20261202_053314_demo_requests from './20261202_053314_demo_requests';
import * as migration_20261209_000001_page_experiment_runs from './20261209_000001_page_experiment_runs';
import * as migration_20261210_000001_generic_scopes_and_goals from './20261210_000001_generic_scopes_and_goals';

import * as migration_20261210_000002_scheduling_and_statistics from './20261210_000002_scheduling_and_statistics';

export const migrations = [
  {
    up: migration_20261201_203600_base.up,
    down: migration_20261201_203600_base.down,
    name: '20261201_203600_base',
  },
  {
    up: migration_20261201_203602_blocks.up,
    down: migration_20261201_203602_blocks.down,
    name: '20261201_203602_blocks',
  },
  {
    up: migration_20261201_204313_experiment_labels.up,
    down: migration_20261201_204313_experiment_labels.down,
    name: '20261201_204313_experiment_labels',
  },
  {
    up: migration_20261202_053134_experiment_tools.up,
    down: migration_20261202_053134_experiment_tools.down,
    name: '20261202_053134_experiment_tools',
  },
  {
    up: migration_20261202_053314_demo_requests.up,
    down: migration_20261202_053314_demo_requests.down,
    name: '20261202_053314_demo_requests'
  },
  {
    up: migration_20261209_000001_page_experiment_runs.up,
    down: migration_20261209_000001_page_experiment_runs.down,
    name: '20261209_000001_page_experiment_runs',
  },
  {
    up: migration_20261210_000001_generic_scopes_and_goals.up,
    down: migration_20261210_000001_generic_scopes_and_goals.down,
    name: '20261210_000001_generic_scopes_and_goals',
  },
  { up: migration_20261210_000002_scheduling_and_statistics.up, down: migration_20261210_000002_scheduling_and_statistics.down, name: '20261210_000002_scheduling_and_statistics' },
];
