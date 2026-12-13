import { Check } from 'lucide-react';
import './ui.css';

export default function Stepper({ steps, current, onStep, label = 'Progress' }) {
  return <ol className="ui-stepper" role="list" aria-label={label}>
    {steps.map((step, index) => {
      const done = index < current;
      const content = <>
        <span className="ui-stepper-indicator" aria-hidden="true">{done ? <Check size={16} /> : index + 1}</span>
        <span>{step.label}</span>
        {done && <span className="sr-only">Completed</span>}
      </>;
      return <li key={step.key} aria-current={index === current ? 'step' : undefined}>
        {done && onStep ? <button type="button" onClick={() => onStep(step.key)}>{content}</button>
          : <span className="ui-stepper-item">{content}</span>}
      </li>;
    })}
  </ol>;
}
