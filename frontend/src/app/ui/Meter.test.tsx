// Los números grandes llevan el punto de los miles también en las personas: el dinero ya lo llevaba.
import { test, expect } from 'vitest';
import { render } from '@testing-library/react';
import { DualGoal } from './Meter';

test('DualGoal: "1.250 de 12.500 lugares"', () => {
  const { container } = render(<DualGoal currentFunding={0} fundingGoal={0} currentVolunteers={1250} volunteersNeeded={12500} />);
  expect(container).toHaveTextContent('1.250 de 12.500 lugares');
});
