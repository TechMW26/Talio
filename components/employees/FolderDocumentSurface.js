'use client'

import { Modal, ModalContent, ModalHeader, ModalBody } from '@/components/ui/fernly'
import DocumentGrid from './DocumentGrid'
import styles from './FolderDocumentSurface.module.css'

export default function FolderDocumentSurface({ folder, onClose, ...gridProps }) {
  return <Modal isOpen onClose={onClose} size="full" backdrop="opaque" scrollBehavior="inside"
    classNames={{ base: `${styles.surface} !bg-transparent !shadow-none !border-0 !rounded-none`, backdrop: styles.backdrop, header: 'px-6 sm:px-10 pt-8 pr-24 text-white', body: 'px-6 sm:px-10 pt-6 pb-12', closeButton: '!top-6 !right-6 text-white bg-black/40' }}>
    <ModalContent>
      <ModalHeader>{folder.name} — Documents</ModalHeader>
      <ModalBody>
        <div>
          {folder.documents.length ? <DocumentGrid documents={folder.documents} {...gridProps} columns={5} /> : <p className="py-24 text-center text-white/80">No documents in this folder yet.</p>}
        </div>
      </ModalBody>
    </ModalContent>
  </Modal>
}
