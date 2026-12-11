import { motion } from 'framer-motion'
import styles from './ToggleSwitch.module.css'

interface ToggleSwitchProps {
  isOn: boolean
  onToggle: () => void
}

function ToggleSwitch({ isOn, onToggle }: ToggleSwitchProps): JSX.Element {
  return (
    <button
      className={`${styles.toggle} ${isOn ? styles.toggleActive : ''}`}
      onClick={onToggle}
      type="button"
    >
      <motion.div
        className={styles.knob}
        animate={{ x: isOn ? 18 : 0 }}
        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
      />
    </button>
  )
}

export default ToggleSwitch
