/**
 * Model Selector Component
 * Dropdown to select AI model
 */

import React from 'react';
import { Dropdown } from '@/components/ui/Dropdown';
import { chatModels, type ModelId } from '@/constants/models';

export interface ModelSelectorProps {
  selectedModel: ModelId;
  onSelectModel: (modelId: ModelId) => void;
  disabled?: boolean;
  disabledModels?: ModelId[];
}

export function ModelSelector({
  selectedModel,
  onSelectModel,
  disabled = false,
  disabledModels,
}: ModelSelectorProps) {
  const items = chatModels.map((model) => ({
    label: model.name,
    value: model.id,
    description: model.description,
    disabled: disabledModels?.includes(model.id),
    disabledReason:
      disabledModels?.includes(model.id) && !model.supportsWebSearch
        ? "Disabled because it doesn’t currently support search."
        : undefined,
  }));

  return (
    <Dropdown
      items={items}
      selectedValue={selectedModel}
      onSelect={(value) => onSelectModel(value as ModelId)}
      disabled={disabled}
    />
  );
}
