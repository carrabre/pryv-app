/**
 * Model Selector Component
 * Dropdown to select AI model
 */

import React from 'react';
import { Dropdown } from '@/components/ui/Dropdown';
import { chatModels, getModel, type ModelId } from '@/constants/models';

export interface ModelSelectorProps {
  selectedModel: ModelId;
  onSelectModel: (modelId: ModelId) => void;
  disabled?: boolean;
}

export function ModelSelector({
  selectedModel,
  onSelectModel,
  disabled = false,
}: ModelSelectorProps) {
  const items = chatModels.map((model) => ({
    label: model.name,
    value: model.id,
    description: model.description,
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

