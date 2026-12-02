import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api.ts';
import { ChannelForm, emptyChannel } from '../components/ChannelForm.tsx';

export function NewChannelPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: api.channels.create,
    onSuccess: (ch) => {
      qc.invalidateQueries({ queryKey: ['channels'] });
      navigate(`/channels/${ch.slug}`);
    },
  });

  return (
    <div className="max-w-5xl space-y-4">
      <h1 className="text-2xl font-semibold">New channel</h1>
      <div className="card">
        <ChannelForm
          initial={emptyChannel}
          submitLabel="Create channel"
          busy={create.isPending}
          error={create.error ? errorMessage(create.error) : null}
          onSubmit={(v) => create.mutate(v)}
        />
      </div>
    </div>
  );
}
