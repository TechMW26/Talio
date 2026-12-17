import { fireEvent, render, screen } from '@testing-library/react'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { avatarThumbnail, profilePhotoFields } from '@/lib/profilePhoto'

const id = '507f1f77bcf86cd799439011'
const url = '/api/images/' + id

test('uses the populated employee photo and saved framing before a stale account alias', () => {
  const employeeId = { profilePicture: url, profilePictureViewport: { x: 8, scale: 1.5 } }
  render(<ProfileAvatar person={{ avatar: '/old.jpg', employeeId }} alt="Employee" size={56} />)
  const image = screen.getByRole('img', { name: 'Employee' })
  expect(image).toHaveAttribute('src', url + '?w=256&h=256')
  expect(image.style.transform).toContain('translate(8%, 0%) scale(1.5)')
  expect(image.parentElement).toHaveStyle({ width: '56px', height: '56px' })
})

test('retries the original once, then shows initials until a new upload', () => {
  const person = { firstName: 'Asha', lastName: 'Singh', profilePictureFileId: id }
  const { rerender } = render(<ProfileAvatar person={person} alt="Asha" />)
  fireEvent.error(screen.getByRole('img'))
  expect(screen.getByRole('img')).toHaveAttribute('src', url)
  fireEvent.error(screen.getByRole('img'))
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText('AS')).toBeVisible()
  rerender(<ProfileAvatar person={{ ...person, profilePicture: '/new.jpg' }} alt="Asha" />)
  expect(screen.getByRole('img')).toHaveAttribute('src', '/new.jpg')
})

test('projects only photo fields and accepts supported legacy and linked records', () => {
  expect(profilePhotoFields({ avatar: '/old.jpg', salary: 10 })).toEqual({ profilePicture: '/old.jpg' })
  expect(profilePhotoFields({ employee: { avatarFileId: id } })).toEqual({ profilePicture: url })
  expect(profilePhotoFields({ profilePicture: '/default-avatar.png' }, { avatar: url, email: 'private' })).toEqual({ profilePicture: url })
  expect(profilePhotoFields({ profilePicture: 'javascript:alert(1)', avatar: '//invalid.example' })).toEqual({})
  expect(profilePhotoFields(null)).toEqual({})
  for (const original of [url + '?signature=value', 'https://example.invalid/p.png', '/assets/person.jpg']) {
    expect(avatarThumbnail(original)).toBe(original)
  }
})
