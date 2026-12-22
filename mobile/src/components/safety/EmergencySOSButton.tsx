import React from "react";
import { MidnightSOSControl, SosControlState } from "./MidnightSOSControl";

export interface EmergencySOSButtonProps {
  onTriggerSOS: () => void;
  sosState?: SosControlState;
  stateTimestamp?: string;
  stateDetail?: string;
  onResolve?: () => void;
}

/**
 * Legacy compatibility wrapper delegating directly to the Midnight Shield SOS control.
 */
export const EmergencySOSButton: React.FC<EmergencySOSButtonProps> = ({
  onTriggerSOS,
  sosState = "idle",
  stateTimestamp,
  stateDetail,
  onResolve,
}) => {
  return (
    <MidnightSOSControl
      sosState={sosState}
      stateTimestamp={stateTimestamp}
      stateDetail={stateDetail}
      onArmCountdown={() => onTriggerSOS()}
      onResolve={onResolve}
    />
  );
};
