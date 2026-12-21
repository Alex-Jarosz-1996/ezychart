import { zodResolver } from '@hookform/resolvers/zod'
import type { ReactNode } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { STRATEGY_KEYS, type StrategyKey } from '../../api'
import styles from './BacktestPanel.module.css'
import { NumberField } from './NumberField'
import { INITIAL_VALUES, STRATEGIES, backtestFormSchema, type BacktestFormValues } from './strategies'

interface Props {
  symbol: string
  running: boolean
  onRun: (values: BacktestFormValues) => void
}

// Running with no strategy at all is not a valid request, so the last one stays ticked.
const toggleStrategy = (selected: StrategyKey[], key: StrategyKey) =>
  selected.includes(key)
    ? selected.length > 1 ? selected.filter((s) => s !== key) : selected
    : [...selected, key]

function ParamGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className={styles.fieldGroup}>
      <legend className={styles.label}>{title}</legend>
      <div className={styles.paramRow}>{children}</div>
    </fieldset>
  )
}

export function BacktestForm({ symbol, running, onRun }: Props) {
  const { control, register, handleSubmit, formState: { errors } } = useForm<BacktestFormValues>({
    resolver: zodResolver(backtestFormSchema),
    defaultValues: INITIAL_VALUES,
  })
  const selected = useWatch({ control, name: 'strategies' })

  return (
    <form className={styles.config} onSubmit={(e) => void handleSubmit(onRun)(e)} noValidate>
      <span className={styles.ticker}>{symbol}</span>

      <fieldset className={styles.fieldGroup}>
        <legend className={styles.label}>Strategies</legend>
        <Controller
          control={control}
          name="strategies"
          render={({ field }) => (
            <div className={styles.checkRow}>
              {STRATEGY_KEYS.map((key) => (
                <label key={key} className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={field.value.includes(key)}
                    onChange={() => field.onChange(toggleStrategy(field.value, key))}
                  />
                  {key.toUpperCase()}
                </label>
              ))}
            </div>
          )}
        />
      </fieldset>

      {STRATEGY_KEYS.filter((key) => selected.includes(key)).map((key) => (
        <ParamGroup key={key} title={STRATEGIES[key].title}>
          {STRATEGIES[key].fields.map(({ name, label, min, max, whole }) => (
            <NumberField
              key={name}
              label={label}
              min={min}
              max={max}
              step={whole ? 1 : 'any'}
              error={errors.params?.[key]?.[name]?.message}
              {...register(`params.${key}.${name}`, { valueAsNumber: true })}
            />
          ))}
        </ParamGroup>
      ))}

      <ParamGroup title="Initial Investment">
        <NumberField
          label="Amount ($)"
          min={1}
          error={errors.initialInvestment?.message}
          {...register('initialInvestment', { valueAsNumber: true })}
        />
      </ParamGroup>

      <button className={styles.runBtn} type="submit" disabled={running}>
        {running ? 'Running…' : 'Run Backtest'}
      </button>
    </form>
  )
}
