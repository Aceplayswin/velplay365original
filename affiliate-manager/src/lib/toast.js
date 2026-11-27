import Swal from 'sweetalert2';

const Toast = Swal.mixin({
  toast: true,
  position: 'top-end',
  showConfirmButton: false,
  timer: 2600,
  timerProgressBar: true,
});

export const toast = {
  success: (title) => Toast.fire({ icon: 'success', title }),
  error: (title) => Toast.fire({ icon: 'error', title }),
};

export async function confirmDialog({ title, text, confirmText = 'Confirm' }) {
  const result = await Swal.fire({
    title,
    text,
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: confirmText,
    confirmButtonColor: '#0f172a',
    cancelButtonColor: '#94a3b8',
  });
  return Boolean(result.isConfirmed);
}
